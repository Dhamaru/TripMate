// Real OS-level push notifications (web-push / VAPID) — a notification
// reaches the user's device even when TripMate isn't open in a tab,
// unlike the in-app bell (NotificationBell.tsx) which only updates
// whatever's currently rendered. Registers itself against every
// Notification write via the hook in shared/schema.ts, so no controller
// or notification-creation call site needs to know push exists.
import { isPushServiceUrl } from "./controllers/push.controller";
import webpush from "web-push";
import { config } from "./config";
import {
  NotificationModel,
  PushSubscriptionModel,
  TripModel,
  UserModel,
  onNotificationCreated,
  type INotification,
  type IPushSubscription,
} from "@shared/schema";
import { lockScreenText } from "@shared/constants";
import { homeZone, isDaytime, zoneFor } from "./services/tripClock";

const enabled = Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);

if (enabled) {
  webpush.setVapidDetails(
    config.VAPID_SUBJECT || "mailto:support@tripmate.app",
    config.VAPID_PUBLIC_KEY!,
    config.VAPID_PRIVATE_KEY!,
  );
} else {
  console.warn(
    "[Push] VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY not set — push notifications disabled, in-app notifications still work normally.",
  );
}

interface PushPayload {
  title: string;
  body: string;
  url?: string;
  /** Shown even while they're looking at TripMate. */
  test?: boolean;
}

/** Sends to one device. False if it didn't get through; a device that's gone is forgotten. */
async function sendTo(sub: IPushSubscription, payload: PushPayload): Promise<boolean> {
  const forget = () => PushSubscriptionModel.deleteOne({ _id: sub._id }).catch(() => {});
  // Rows saved before the subscribe allowlist existed could point anywhere.
  if (!isPushServiceUrl(sub.endpoint)) {
    await forget();
    return false;
  }
  try {
    // High urgency wakes a sleeping Android phone. After twelve hours "your
    // trip is tomorrow" may no longer be true, so it isn't delivered.
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: sub.keys },
      JSON.stringify(payload),
      { urgency: "high", TTL: 12 * 60 * 60 },
    );
    return true;
  } catch (err: any) {
    // 404/410 = the browser/OS unsubscribed this endpoint on its own
    // (uninstall, cleared data, expired) — stop trying it, not an error.
    if (err?.statusCode === 404 || err?.statusCode === 410) await forget();
    else console.error("[Push] send failed:", err?.message || err);
    return false;
  }
}

export async function sendPushToUser(userId: string, payload: PushPayload) {
  if (!enabled) return;
  const subs = await PushSubscriptionModel.find({ userId });
  await Promise.all(subs.map((sub) => sendTo(sub, payload)));
}

/** "Send me a test notification": to the device that asked, whatever the hour. */
export async function sendTest(userId: string, endpoint: string): Promise<boolean> {
  const sub = enabled && (await PushSubscriptionModel.findOne({ userId, endpoint }));
  return (
    !!sub &&
    sendTo(sub, {
      title: "Notifications work",
      body: "TripMate can reach you on this device.",
      test: true,
    })
  );
}

const TRIP_FIELDS =
  "destination startDate days places itinerary timeZone timeZones userId collaborators.userId";

// Several edits in a row, or three reminders at once, make one alert.
const GATHER_MS = 20_000;
const gathering = new Set<string>();

/** Holds a phone's alert for a moment, then sendHeldPushes sends it. The bell has it at once. */
export async function deliver(doc: INotification) {
  if (!enabled || !(await PushSubscriptionModel.exists({ userId: doc.userId }))) return;
  await NotificationModel.updateOne(
    { _id: doc._id },
    { $set: { pushHeld: true } },
    { timestamps: false },
  );
  if (gathering.has(doc.userId)) return;
  gathering.add(doc.userId);
  // A restart loses this timer, not the alert: the hourly run finds it.
  setTimeout(() => {
    gathering.delete(doc.userId);
    sendHeldPushes(new Date(), doc.userId).catch((err) =>
      console.error("[Push] delivery failed:", err),
    );
  }, GATHER_MS).unref();
}

/**
 * Sends what's waiting, one alert per person and trip, if it's daytime for them
 * (zoneFor says where). Runs after each burst, and hourly for the night's.
 */
export async function sendHeldPushes(now = new Date(), userId?: string) {
  const rows = await NotificationModel.find({ pushHeld: true, ...(userId && { userId }) })
    .sort({ createdAt: 1 })
    .limit(1000);
  const groups = new Map<string, INotification[]>();
  for (const row of rows) {
    const key = `${row.tripId}:${row.userId}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    const { userId, tripId } = group[0];
    const trip = tripId ? await TripModel.findById(tripId).select(TRIP_FIELDS).lean() : null;
    const zone = trip ? await zoneFor(trip as any, userId, now) : await homeZone(userId);
    if (!isDaytime(zone, now)) continue;
    // Claimed before sending, so two overlapping runs can't both send.
    const ids = group.map((n) => n._id);
    const claimed = await NotificationModel.updateMany(
      { _id: { $in: ids }, pushHeld: true },
      { $unset: { pushHeld: 1 } },
      { timestamps: false },
    );
    // They may have left, read it, or switched that kind off since.
    const theirs =
      !tripId ||
      [trip?.userId, ...(trip?.collaborators ?? []).map((c: any) => c.userId)].some(
        (id) => String(id) === userId,
      );
    if (!claimed.modifiedCount || !theirs) continue;
    const person = await UserModel.findById(userId).select("mutedNotificationTypes").lean();
    const news = group.filter((n) => !n.read && !person?.mutedNotificationTypes?.includes(n.type));
    if (news.length === 0) continue;
    const last = news[news.length - 1];
    const count = news.reduce((sum, n) => sum + (n.count ?? 1), 0);
    await sendPushToUser(
      userId,
      news.length === 1
        ? { title: last.title, body: lockScreenText(last), url: last.link }
        : {
            title: trip
              ? `${count} updates on your trip to ${trip.destination}`
              : `${count} updates from TripMate`,
            body: [...new Set(news.map((n) => n.title))].slice(-3).join(" · "),
            url: news.every((n) => n.link === last.link)
              ? last.link
              : trip
                ? `/app/trips/${tripId}`
                : "/app/home",
          },
    );
  }
}

onNotificationCreated((doc: INotification) => {
  deliver(doc).catch((err) => console.error("[Push] delivery failed:", err));
});
