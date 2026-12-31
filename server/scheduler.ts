// Daily reminder sweep — the app's only scheduled job. Started as a single
// pre-trip "N days to go" notification; now covers the whole trip
// lifecycle (pre-trip prep, day-by-day while traveling, and a warm
// send-off after) at fixed milestones, once each (guarded by
// trip.remindersSent).
//
// Render runs a single web instance, so an in-process cron is fine and
// no distributed lock is needed; the $addToSet on remindersSent is a
// soft guard against an accidental double-run anyway. If this ever scales
// to multiple instances, move this to a dedicated worker.

import cron from "node-cron";
import {
  TripModel,
  JournalEntryModel,
  PackingListModel,
  UserModel,
  SessionModel,
} from "@shared/schema";
import { deleteUserData } from "./services/deleteUserData";
import { keptGuestIds } from "./services/guestKeeping";
import { normalizeCurrency } from "@shared/currency";
import { hasCities, placeOn, short } from "@shared/places";
import { notifyTripParticipants } from "./notifications";
import { sendHeldPushes } from "./push";
import { runVotingSweep } from "./services/voting";
import {
  daysUntil,
  firstSpot,
  isDaytime,
  localClock,
  ownZone,
  tripNow,
} from "./services/tripClock";
import { weatherHandler } from "./agent/tools/handlers/weatherHandler";

const DAY_MS = 86_400_000;

// Real numbers, not a generic "check your list" — how many of a trip's
// packing items are actually checked off right now.
async function packingProgressLine(tripId: string): Promise<string | null> {
  const lists = await PackingListModel.find({ tripId });
  const items = lists.flatMap((l) => l.items || []);
  if (items.length === 0) return null;
  const packed = items.filter((i) => i.packed).length;
  if (packed >= items.length) return "Your packing list is fully checked off — nice.";
  return `You've packed ${packed} of ${items.length} items so far.`;
}

// Best-effort — weatherHandler already has its own cache/error handling
// (server/agent/tools/handlers/weatherHandler.ts), a failure here just
// means the reminder ships without the weather line, never blocks it.
async function weatherLine(trip: TripDoc): Promise<string | null> {
  try {
    // A name can mean another town (Goa comes back as Genoa), so ask by place.
    const location = firstSpot(trip) ?? trip.destination;
    const result = await weatherHandler({ location });
    if (!result.success || !result.data) return null;
    const d = result.data as {
      conditionsSummary?: string;
      avgLowTemp?: number;
      avgHighTemp?: number;
    };
    if (d.avgLowTemp == null || d.avgHighTemp == null) return null;
    const conditions = (d.conditionsSummary || "mixed conditions").toLowerCase();
    return `Expect ${conditions}, around ${d.avgLowTemp}-${d.avgHighTemp}°C.`;
  } catch {
    return null;
  }
}

interface TripDoc {
  _id: unknown;
  destination: string;
  days: number;
  budget?: number;
  currency?: string;
  expenses?: Array<{ amount: number }>;
  itinerary?: Array<{ dayIndex?: number; activities?: Array<{ title?: string; time?: string }> }>;
  remindersSent?: string[];
}

interface Milestone {
  key: string;
  days: number; // daysUntil(startDate) this fires at
  title: string;
  message: (trip: TripDoc) => Promise<string> | string;
  /** Where a tap goes for members, if not the plan. */
  link?: (trip: TripDoc) => string;
  /** For friends who joined to vote, when the usual words name something they can't open. */
  forFriends?: (trip: TripDoc) => string;
}

const MILESTONES: Milestone[] = [
  {
    key: "T-7",
    days: 7,
    title: "One week to go",
    message: (t) =>
      `Your trip to ${t.destination} starts in a week — a good time to firm up the itinerary.`,
  },
  {
    key: "T-3",
    days: 3,
    title: "3 days until your trip",
    message: async (t) => {
      const packing = await packingProgressLine(String(t._id));
      return `Your trip to ${t.destination} is in 3 days.${packing ? " " + packing : " Check your packing list and bookings."}`;
    },
    link: (t) => `/app/packing?tripId=${String(t._id)}`,
    forFriends: (t) => `Your trip to ${t.destination} is in 3 days.`,
  },
  {
    key: "T-1",
    days: 1,
    title: "Your trip is tomorrow",
    message: async (t) => {
      const weather = await weatherLine(t);
      return (
        `You leave for ${t.destination} tomorrow. Have a great trip! We're glad to be part of this journey with you.` +
        (weather ? ` ${weather}` : "") +
        ` One last thing — the Emergency page has local numbers for ${t.destination}, worth a quick look before you go.`
      );
    },
    forFriends: (t) => `You leave for ${t.destination} tomorrow. Have a great trip!`,
  },
  {
    key: "start",
    days: 0,
    title: "Your trip starts today",
    message: (t) =>
      `Today's the day — your trip to ${t.destination} begins. Safe travels, and have an amazing time!`,
  },
];

// First activity of a given itinerary day, for the daily "here's today"
// digest while a trip is in progress.
function firstActivityLine(trip: TripDoc, dayIndex: number): string | null {
  const day = trip.itinerary?.find((d) => d.dayIndex === dayIndex);
  const first = day?.activities?.[0];
  if (!first?.title) return null;
  return first.time
    ? `First up today: ${first.title} at ${first.time}.`
    : `First up today: ${first.title}.`;
}

// Only expenses in the trip's currency: a "$20" expense on an INR trip is
// not ₹20, and there's no exchange rate here to convert it.
function totalSpent(trip: TripDoc): number {
  const home = normalizeCurrency(trip.currency);
  return (trip.expenses || [])
    .filter((e: any) => normalizeCurrency(e.currency, home) === home)
    .reduce((sum, e) => sum + (e.amount || 0), 0);
}

const planOf = (trip: { _id: unknown }) => `/app/trips/${String(trip._id)}?tab=itinerary`;

/** Which friends get it: null is not for them, undefined is the same words. */
type ForFriends = { message?: string; link?: string } | null;

export async function runReminderSweep(now = new Date()): Promise<void> {
  const horizon = new Date(now.getTime() + 9 * DAY_MS);
  // Trips that started well in the past are done mattering here — bounds
  // the query without needing to know each trip's own length up front.
  // 60 days comfortably covers any realistic trip plus a few days' buffer
  // past checkout for the "welcome back" notice below.
  const lookback = new Date(now.getTime() - 60 * DAY_MS);

  const trips = await TripModel.find({
    status: { $ne: "completed" },
    startDate: { $ne: null, $gte: lookback, $lte: horizon },
  }).select("+timeZone +timeZones");

  let sent = 0;
  const fire = async (
    trip: (typeof trips)[number],
    key: string,
    title: string,
    message: string,
    link?: string,
    forFriends: ForFriends = {},
    only?: string,
  ) => {
    // Sent to everyone at once, before reminders went by each person's own clock.
    const all = only ? key.replace(`:${only}`, "") : key;
    if (trip.remindersSent?.some((k) => k === key || k === all)) return;
    // Claim the reminder first, atomically: the sweep now runs hourly and on
    // boot, and two overlapping runs must not both notify.
    const claimed = await TripModel.findOneAndUpdate(
      { _id: trip._id, remindersSent: { $ne: key } },
      { $addToSet: { remindersSent: key } },
      { timestamps: false, returnDocument: "after" },
    );
    if (!claimed) return;
    // Who's on the trip now: someone may have left since the list was read.
    await notifyTripParticipants(
      claimed,
      "",
      {
        type: "trip-reminder",
        title,
        message,
        link: link ?? planOf(trip),
        tripId: String(trip._id),
      },
      { forFriends, only },
    );
    sent++;
  };

  for (const trip of trips) {
    if (!trip.startDate) continue;
    const { zone, dayIndex } = await tripNow(trip as any, now);
    const d = -dayIndex;

    // ── Pre-trip: each person by their own clock ─────────────────────
    if (d > 0) {
      const people = [trip.userId, ...(trip.collaborators ?? []).map((c) => c.userId)];
      for (const id of new Set(people.map(String))) {
        const theirs = await ownZone(trip as any, id);
        if (!isDaytime(theirs, now)) continue;
        const left = daysUntil(trip.startDate, localClock(theirs, now).day);
        const m = left > 0 && MILESTONES.find((x) => x.days === left);
        if (!m) continue;
        const key = `${m.key}:${id}`;
        if (trip.remindersSent?.some((k) => k === key || k === m.key)) continue;
        const friends = m.forFriends?.(trip);
        const forFriends = friends ? { message: friends, link: planOf(trip) } : {};
        await fire(trip, key, m.title, await m.message(trip), m.link?.(trip), forFriends, id);
      }
      continue;
    }

    // ── From day 1: the destination's clock ──────────────────────────
    if (!isDaytime(zone, now)) continue;
    const milestone = MILESTONES.find((m) => m.days === d);
    if (milestone) {
      if (trip.remindersSent?.includes(milestone.key)) continue;
      const friends = milestone.forFriends?.(trip);
      await fire(
        trip,
        milestone.key,
        milestone.title,
        await milestone.message(trip),
        undefined,
        friends ? { message: friends } : {},
      );
      continue;
    }

    // ── In progress / after the trip ─────────────────────────────────
    const dayOfTrip = -d; // 0 = start day (handled above), 1 = second day, ...
    if (dayOfTrip > trip.days + 2) continue; // too long ago to still matter

    if (dayOfTrip > 0 && dayOfTrip < trip.days - 1) {
      // A real middle day of a multi-day trip.
      const activity = firstActivityLine(trip, dayOfTrip);
      const { name, from } = placeOn(trip, dayOfTrip);
      const city = short(name);
      await fire(
        trip,
        `day-${dayOfTrip}`,
        `Day ${dayOfTrip + 1} in ${hasCities(trip) ? city : trip.destination}`,
        from
          ? [`Today you go from ${short(from)} to ${city}.`, activity].filter(Boolean).join(" ")
          : activity ||
              `Hope ${hasCities(trip) ? city : trip.destination} is treating you well today!`,
      );

      // Each of these fires at most once across the whole trip, on
      // whichever day's sweep first finds the condition true.
      if (!trip.remindersSent?.includes("journal-nudge")) {
        const hasEntry = await JournalEntryModel.exists({ tripId: trip._id });
        if (!hasEntry) {
          await fire(
            trip,
            "journal-nudge",
            "Capture this trip while it's fresh",
            "You haven't logged a journal entry for this trip yet — even a few lines now beat trying to remember it all later.",
            `/app/journal`,
            null,
          );
        }
      }

      if (trip.budget && !trip.remindersSent?.includes("budget-alert")) {
        const spent = totalSpent(trip);
        const elapsedRatio = (dayOfTrip + 1) / trip.days;
        const spendRatio = spent / trip.budget;
        // Spending noticeably ahead of the trip's own pace — a real signal,
        // not "you spent money" for its own sake.
        if (spendRatio > elapsedRatio + 0.25 && spendRatio > 0.5) {
          await fire(
            trip,
            "budget-alert",
            "A quick budget check-in",
            `You're ${Math.round(spendRatio * 100)}% through your budget with ${trip.days - dayOfTrip - 1} day(s) left — worth a glance at the Budget tab.`,
            `/app/trips/${String(trip._id)}?tab=budget`,
            null,
          );
        }
      }
    } else if (dayOfTrip === trip.days - 1 && trip.days > 1) {
      // Last day.
      const { name, from } = placeOn(trip, dayOfTrip);
      const last = hasCities(trip) ? short(name) : trip.destination;
      await fire(
        trip,
        "last-day",
        from ? "Last day of your trip" : `Last day in ${last}`,
        from
          ? `Today you go from ${short(from)} to ${last}, and it's the last day of your trip.`
          : `It's your last day in ${last} — anything left on the list? Make it count.`,
      );
    } else if (dayOfTrip === trip.days) {
      // The day after checkout — a warm send-off, and an invitation to
      // share how it went (real per-trip feedback, not a generic form).
      await fire(
        trip,
        "post-trip",
        "Welcome back!",
        `Hope ${trip.destination} was everything you hoped for. We'd love to hear how it went — takes a minute, and helps us make the next one even better.`,
        `/app/feedback?tripId=${String(trip._id)}&type=trip-experience&destination=${encodeURIComponent(trip.destination)}`,
        {
          message: `Hope ${trip.destination} was everything you hoped for.`,
          link: planOf(trip),
        },
      );
    }
  }

  if (sent > 0) console.log(`[scheduler] reminder sweep sent ${sent} notification(s)`);
}

// Guest accounts are one-tap and anonymous; nothing ever removed them, so
// they and their trips piled up on the 512MB free database. A guest with a
// live session is still using the app and is kept; once every session has
// expired the guest can't sign back in, so the data is unreachable anyway.
// Room guests go by their trips instead (keepsGuestsUntil): their vote counts
// for as long as they can come back, and goes when they do.
const GUEST_MAX_AGE_DAYS = 30;
export async function purgeOldGuests(): Promise<number> {
  const cutoff = new Date(Date.now() - GUEST_MAX_AGE_DAYS * 86400000);
  const active = await SessionModel.find({
    userId: { $regex: /^guest_/ },
    revoked: { $ne: true },
    expiresAt: { $gt: new Date() },
  }).distinct("userId");
  const guests = await UserModel.find({
    isGuest: true,
    createdAt: { $lt: cutoff },
    $or: [
      { isRoomGuest: true, _id: { $nin: await keptGuestIds() } },
      { isRoomGuest: { $ne: true }, _id: { $nin: active } },
    ],
  })
    .select("_id")
    .limit(200)
    .lean();
  let removed = 0;
  for (const g of guests) {
    try {
      // They may have made an account since the list was read.
      if (!(await UserModel.exists({ _id: g._id, isGuest: true }))) continue;
      await deleteUserData(String(g._id));
      removed++;
    } catch (e) {
      console.error("[scheduler] a guest couldn't be removed, trying again tomorrow:", e);
    }
  }
  if (removed) console.log(`[scheduler] removed ${removed} old guest account(s)`);
  return removed;
}

export function startScheduler(): void {
  // Both wait for daytime themselves (services/tripClock.ts).
  const sweep = () => {
    runReminderSweep().catch((e) => console.error("[scheduler] reminder sweep failed:", e));
    runVotingSweep().catch((e) => console.error("[scheduler] voting sweep failed:", e));
    sendHeldPushes().catch((e) => console.error("[scheduler] held notifications failed:", e));
  };
  // Milestones match an exact day, and on Render's free tier the server
  // sleeps when idle: a once-a-day 09:00 run was skipped whenever the
  // instance was asleep at that minute. Hourly plus once shortly after boot
  // covers any time the server is awake that day; reminders are claimed
  // atomically, so repeats are no-ops. (.github/workflows/wake.yml wakes it
  // every six hours, so every time zone gets a daytime run.)
  cron.schedule("15 * * * *", sweep);
  cron.schedule("45 3 * * *", () =>
    purgeOldGuests().catch((e) => console.error("[scheduler] guest purge failed:", e)),
  );
  setTimeout(sweep, 60_000).unref?.();
}
