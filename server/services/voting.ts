// When a trip's vote closes, and what happens then. Nothing is deleted: a stop the group
// skipped moves whole, votes and all, from the plan to voting.skipped, and can come back.
import { nanoid } from "nanoid";
import { TripModel, type Voting } from "@shared/schema";
import { ConflictError, NotFoundError } from "../errors";
import { notifyTripParticipants } from "../notifications";
import { stopsOf, votingClosed } from "../utils/votingView";
import { countedVotes, voteKeyOf } from "./removeVotes";
import { socketService } from "./SocketService";
import { ownZone } from "./tripClock";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

type Next = { itinerary?: any[]; voting: Voting | null };

/** The time has passed, and nobody has counted yet. */
export const votingDue = (trip: any, now = new Date()): boolean =>
  !trip?.voting?.closedAt && votingClosed(trip, now);

/**
 * Reads a trip, works out what's next, and saves it only if nobody else wrote in
 * between, so a vote or an edit that lands meanwhile is never lost.
 */
async function change(filter: object, make: (trip: any) => Next | null): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const trip: any = await TripModel.findOne(filter)
      .select("userId itinerary collaborators voting updatedAt")
      .lean();
    if (!trip) throw new NotFoundError("Trip not found");
    const next = make(trip);
    if (!next) return;
    const seen = trip.updatedAt ?? null;
    const set: Record<string, unknown> = {
      updatedAt: new Date((seen ? new Date(seen).getTime() : 0) + 1),
    };
    const unset: Record<string, ""> = {};
    if (next.itinerary) set.itinerary = next.itinerary;
    if (!next.voting) unset.voting = "";
    // One by one: a reminder can be claimed while this runs.
    else
      for (const key of ["closesAt", "closedAt", "toDecide", "skipped"] as const) {
        if (next.voting[key] === undefined) unset[`voting.${key}`] = "";
        else set[`voting.${key}`] = next.voting[key];
      }
    // A new round, so a new reminder.
    if (next.voting && trip.voting?.closedAt && !next.voting.closedAt)
      unset["voting.reminded"] = "";
    const saved = await TripModel.updateOne(
      { _id: trip._id, updatedAt: seen },
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { timestamps: false },
    );
    if (saved.matchedCount) {
      // Everyone looking at the trip asks for it again.
      socketService.broadcastMutation(String(trip._id), {
        type: "itinerary-updated",
        data: next.itinerary ?? trip.itinerary,
        silent: true,
      });
      return;
    }
  }
  throw new ConflictError("The trip kept changing. Try again.");
}

/** More in than skipping stays, more skipping goes, and a tie or no votes is the organiser's. */
function count(trip: any, closedAt: Date): Next {
  const toDecide: string[] = [];
  const skipped = [...(trip.voting?.skipped ?? [])];
  const itinerary = (trip.itinerary ?? []).map((day: any, dayIndex: number) => ({
    ...day,
    activities: (day?.activities ?? []).flatMap((act: any) => {
      const activity = act.id ? act : { ...act, id: nanoid() };
      // Older trips stored nothing but the score.
      const score = Object.keys(act.userVotes ?? {}).length
        ? countedVotes(act.userVotes, trip.collaborators).votes
        : Number(act.votes) || 0;
      if (score < 0) {
        skipped.push({ dayIndex, activity });
        return [];
      }
      if (score === 0) toDecide.push(String(activity.id));
      return [activity];
    }),
  }));
  return { itinerary, voting: { ...trip.voting, closedAt, toDecide, skipped } };
}

/** Skipped stops back on their days, or the last one if the trip got shorter. */
function putBack(itinerary: any[], skipped: any[]) {
  const here = new Set(stopsOf(itinerary).map((a) => String(a.id)));
  const back = skipped.filter((s) => !here.has(String(s.activity.id)));
  return itinerary.map((day, i) => ({
    ...day,
    activities: [
      ...(day?.activities ?? []),
      ...back
        .filter((s) => Math.min(s.dayIndex, itinerary.length - 1) === i)
        .map((s) => s.activity),
    ],
  }));
}

/** Counts a vote whose time has passed. Safe to call twice. */
export async function settleVoting(tripId: string, now = new Date()): Promise<void> {
  await change({ _id: tripId }, (trip) =>
    votingDue(trip, now) ? count(trip, new Date(trip.voting.closesAt)) : null,
  );
}

/** Sets, moves or removes the deadline. After the vote has closed, it opens again. */
export async function setDeadline(tripId: string, userId: string, closesAt: Date | null) {
  await change({ _id: tripId, userId }, (trip) => {
    const v: Voting = trip.voting ?? {};
    if (!v.closedAt)
      return {
        voting: closesAt
          ? { ...v, closesAt }
          : v.skipped?.length
            ? { ...v, closesAt: undefined }
            : null,
      };
    const days = trip.itinerary ?? [];
    // With no days left there's nowhere to put them, so they stay in Skipped.
    return {
      itinerary: putBack(days, v.skipped ?? []),
      voting: { closesAt: closesAt ?? undefined, skipped: days.length ? undefined : v.skipped },
    };
  });
}

export async function closeNow(tripId: string, userId: string, now = new Date()) {
  await change({ _id: tripId, userId }, (trip) => {
    if (trip.voting?.closedAt) return null; // two taps
    if (!trip.voting?.closesAt) throw new ConflictError("This trip has no voting deadline.");
    return count(trip, now);
  });
}

/** The organiser keeps or skips a stop the group left open, or brings a skipped one back. */
export async function decideStop(tripId: string, userId: string, id: string, keep: boolean) {
  await change({ _id: tripId, userId }, (trip) => {
    const v: Voting = trip.voting ?? {};
    if (!v.closedAt) throw new ConflictError("Voting is still open.");
    const days: any[] = trip.itinerary ?? [];
    const skipped = v.skipped ?? [];
    const toDecide = v.toDecide ?? [];
    const out = skipped.find((s) => String(s.activity.id) === id);
    if (out && keep) {
      if (!days.length) throw new ConflictError("Add a day to the plan first.");
      return {
        itinerary: putBack(days, [out]),
        voting: { ...v, skipped: skipped.filter((s) => s !== out) },
      };
    }
    if (!toDecide.includes(id)) return null; // two taps, or it was deleted since
    const voting = { ...v, toDecide: toDecide.filter((d) => d !== id) };
    if (keep) return { voting };
    const dayIndex = days.findIndex((d) => stopsOf([d]).some((a) => String(a.id) === id));
    if (dayIndex < 0) return { voting };
    const activity = stopsOf([days[dayIndex]]).find((a) => String(a.id) === id);
    return {
      itinerary: days.map((d, i) =>
        i === dayIndex ? { ...d, activities: d.activities.filter((a: any) => a !== activity) } : d,
      ),
      voting: { ...voting, skipped: [...skipped, { dayIndex, activity }] },
    };
  });
}

/**
 * Hourly: counts votes whose time has passed, and reminds people who haven't voted on
 * anything, once, in the last 24 hours. Someone who joined within the hour is probably
 * voting now, so they wait for the next run.
 */
export async function runVotingSweep(now = new Date()): Promise<void> {
  const open = { "voting.closedAt": { $exists: false } };
  const due = await TripModel.find({ ...open, "voting.closesAt": { $lte: now } }).distinct("_id");
  for (const id of due) {
    await settleVoting(String(id), now).catch((e) =>
      console.error("[voting] not counted, trying again next hour:", e?.message),
    );
  }

  const soon = await TripModel.find({
    ...open,
    "voting.closesAt": { $gt: now, $lte: new Date(now.getTime() + DAY_MS) },
  }).select("+voting.reminded +timeZone +timeZones");
  for (const trip of soon) {
    const stops = stopsOf(trip.itinerary);
    if (!stops.length) continue;
    const people = [
      String(trip.userId),
      ...(trip.collaborators ?? [])
        .filter((c: any) => !c.out && now.getTime() - +new Date(c.joinedAt ?? 0) > HOUR_MS)
        .map((c) => String(c.userId)),
    ];
    for (const id of new Set(people)) {
      const key = voteKeyOf(id);
      if (stops.some((a) => a?.userVotes?.[key])) continue;
      const closesAt = trip.voting!.closesAt!;
      // Claimed first, and only while the deadline is still the one just read.
      const claimed = await TripModel.updateOne(
        { _id: trip._id, ...open, "voting.closesAt": closesAt, "voting.reminded": { $ne: id } },
        { $addToSet: { "voting.reminded": id } },
        { timestamps: false },
      );
      if (!claimed.modifiedCount) continue;
      const when = new Intl.DateTimeFormat("en-IN", {
        timeZone: await ownZone(trip as any, id),
        weekday: "long",
        day: "numeric",
        month: "long",
        hour: "numeric",
        minute: "2-digit",
      }).format(closesAt);
      await notifyTripParticipants(
        trip,
        "",
        {
          type: "trip-reminder",
          title: "Voting closes soon",
          message: `Voting on your trip to ${trip.destination} closes on ${when}. You haven't voted yet.`,
          link: `/app/trips/${String(trip._id)}?tab=itinerary&vote=first`,
          tripId: String(trip._id),
        },
        { only: id },
      ).catch((e) => console.error("[voting] reminder failed:", e?.message));
    }
  }
}
