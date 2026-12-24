// Daily totals that show whether Trip Rooms work: how many trips were created,
// had an invite shared, got a guest and got a first vote. Only numbers per day
// are stored: no user, trip, place, address or device.

import mongoose, { Schema } from "mongoose";
import { TripModel, UserModel } from "@shared/schema";
import { TEST_EMAIL_RE } from "../utils/testAccounts";

const COUNTS = [
  "tripsCreated",
  "invitesShared",
  "guestsJoined",
  "firstVotes",
  // Trips that reached at least one guest and one vote, on the day they did.
  // Each trip counts once, so adding up the days gives distinct trips.
  "groupTrips",
] as const;
type Count = (typeof COUNTS)[number];
type DailyCount = { _id: string } & Partial<Record<Count, number>>;

export const DailyCountModel =
  (mongoose.models.DailyCount as mongoose.Model<DailyCount>) ||
  mongoose.model<DailyCount>(
    "DailyCount",
    new Schema<DailyCount>(
      { _id: String, ...Object.fromEntries(COUNTS.map((c) => [c, Number])) } as any,
      { versionKey: false },
    ),
  );

const add = (count: Count) =>
  DailyCountModel.updateOne(
    { _id: new Date().toISOString().slice(0, 10) },
    { $inc: { [count]: 1 } },
    { upsert: true },
  );

const isTestAccount = async (id: string) =>
  TEST_EMAIL_RE.test(id) || Boolean(await UserModel.exists({ _id: id, email: TEST_EMAIL_RE }));

// Trips of people trying the app without an account aren't counted either,
// the same rule as the public numbers.
const isRealOwner = async (id: string) =>
  !(await isTestAccount(id)) &&
  Boolean(await UserModel.exists({ _id: id, isGuest: { $ne: true } }));

/** Marks a step on the trip; false when it was already marked. */
async function firstTime(tripId: string, step: "shared" | "joined" | "voted") {
  const res = await TripModel.updateOne(
    { _id: tripId, [`counted.${step}`]: { $ne: true } },
    { $set: { [`counted.${step}`]: true } },
    // Voting checks updatedAt to spot someone else's change; this isn't one.
    { timestamps: false },
  );
  return res.modifiedCount === 1;
}

async function count(event: "created" | "shared" | "joined" | "voted", tripId: string, by: string) {
  // Most votes aren't a trip's first: stop before looking anyone up.
  if (event === "voted" && (await TripModel.exists({ _id: tripId, "counted.voted": true }))) return;
  const trip = await TripModel.findById(tripId).select("userId").lean();
  if (!trip || !(await isRealOwner(String(trip.userId))) || (await isTestAccount(by))) return;

  if (event === "created") return void (await add("tripsCreated"));
  if (event === "shared") {
    if (await firstTime(tripId, "shared")) await add("invitesShared");
    return;
  }
  const first = await firstTime(tripId, event);
  if (event === "joined") await add("guestsJoined");
  else if (first) await add("firstVotes");

  const both = await TripModel.updateOne(
    { _id: tripId, "counted.joined": true, "counted.voted": true, "counted.both": { $ne: true } },
    { $set: { "counted.both": true } },
    { timestamps: false },
  );
  if (both.modifiedCount === 1) await add("groupTrips");
}

/** Never throws and never holds up the request it's called from. */
export function countTripEvent(...args: Parameters<typeof count>): void {
  void count(...args).catch((e) => console.error("[dailyCounts] not counted:", e?.message));
}

/** The last `days` days, newest first, and the number of group trips so far. */
export async function readDailyCounts(days: number) {
  const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const [rows, total] = await Promise.all([
    DailyCountModel.find({ _id: { $gte: since } })
      .sort({ _id: -1 })
      .lean(),
    DailyCountModel.aggregate([{ $group: { _id: null, n: { $sum: "$groupTrips" } } }]),
  ]);
  return {
    groupTripsSoFar: total[0]?.n ?? 0,
    days: rows.map((r) => ({
      day: r._id,
      ...Object.fromEntries(COUNTS.map((c) => [c, r[c] ?? 0])),
    })),
  };
}
