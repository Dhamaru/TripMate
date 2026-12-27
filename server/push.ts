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
} from "@shared/schema";
import { isDaytime, zoneFor } from "./services/tripClock";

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

export async function sendPushToUser(
  userId: string,
  payload: { title: string; body: string; url?: string },
) {
  if (!enabled) return;
  const subs = await PushSubscriptionModel.find({ userId });
  if (subs.length === 0) return;

  const json = JSON.stringify(payload);
  await Promise.all(
    subs.map(async (sub) => {
      // Rows saved before the subscribe allowlist existed could point anywhere.
      if (!isPushServiceUrl(sub.endpoint)) {
        await PushSubscriptionModel.deleteOne({ _id: sub._id }).catch(() => {});
        return;
      }
      try {
        // High urgency wakes a sleeping Android phone. After twelve hours "your
        // trip is tomorrow" may no longer be true, so it isn't delivered.
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, json, {
          urgency: "high",
          TTL: 12 * 60 * 60,
        });
      } catch (err: any) {
        // 404/410 = the browser/OS unsubscribed this endpoint on its own
        // (uninstall, cleared data, expired) — stop trying it, not an error.
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await PushSubscriptionModel.deleteOne({ _id: sub._id }).catch(() => {});
        } else {
          console.error("[Push] send failed:", err?.message || err);
        }
      }
    }),
  );
}

const TRIP_FIELDS = "destination startDate days itinerary timeZone userId collaborators.userId";

/** News about a trip waits for daytime (zoneFor says where); the bell has it at once. */
export async function deliver(doc: INotification, now = new Date()) {
  if (!enabled || !(await PushSubscriptionModel.exists({ userId: doc.userId }))) return;
  if (doc.tripId) {
    const trip = await TripModel.findById(doc.tripId).select(TRIP_FIELDS).lean();
    if (trip && !isDaytime(await zoneFor(trip as any, doc.userId, now), now)) {
      await NotificationModel.updateOne({ _id: doc._id }, { $set: { pushHeld: true } });
      return;
    }
  }
  await sendPushToUser(doc.userId, { title: doc.title, body: doc.message, url: doc.link });
}

/** Sends what waited overnight, one push per person and trip. Runs hourly. */
export async function sendHeldPushes(now = new Date()) {
  const rows = await NotificationModel.find({ pushHeld: true }).sort({ createdAt: 1 }).limit(1000);
  const groups = new Map<string, INotification[]>();
  for (const row of rows) {
    const key = `${row.tripId}:${row.userId}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    const { userId, tripId } = group[0];
    const trip = await TripModel.findById(tripId).select(TRIP_FIELDS).lean();
    if (trip && !isDaytime(await zoneFor(trip as any, userId, now), now)) continue;
    // Claimed before sending, so two overlapping runs can't both send.
    const ids = group.map((n) => n._id);
    const claimed = await NotificationModel.updateMany(
      { _id: { $in: ids }, pushHeld: true },
      { $unset: { pushHeld: 1 } },
      { timestamps: false },
    );
    // They may have left, read it, or switched that kind off since.
    const onTrip =
      trip &&
      [trip.userId, ...(trip.collaborators ?? []).map((c: any) => c.userId)].some(
        (id) => String(id) === userId,
      );
    if (!claimed.modifiedCount || !onTrip) continue;
    const person = await UserModel.findById(userId).select("mutedNotificationTypes").lean();
    const news = group.filter((n) => !n.read && !person?.mutedNotificationTypes?.includes(n.type));
    if (news.length === 0) continue;
    const last = news[news.length - 1];
    await sendPushToUser(
      userId,
      news.length === 1
        ? { title: last.title, body: last.message, url: last.link }
        : {
            title: `${news.length} updates on your trip to ${trip.destination}`,
            body: `Latest: ${last.message}`,
            url: `/app/trips/${tripId}`,
          },
    );
  }
}

onNotificationCreated((doc: INotification) => {
  deliver(doc).catch((err) => console.error("[Push] delivery failed:", err));
});
