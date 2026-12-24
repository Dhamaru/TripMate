import { TripModel } from "@shared/schema";

const DAY = 86400000;
const AFTER_TRIP_DAYS = 7;
const UNDATED_DAYS = 90;

/** When a trip stops keeping its room guests. */
export function keepsGuestsUntil(trip: {
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  days?: number;
  updatedAt?: Date | string;
}): number {
  const start = trip.startDate ? new Date(trip.startDate).getTime() : NaN;
  const end = trip.endDate ? new Date(trip.endDate).getTime() : NaN;
  const lastDays = [end, start + (Math.max(1, trip.days ?? 1) - 1) * DAY].filter(Number.isFinite);
  // The last day itself counts in full, then seven more.
  if (lastDays.length) return Math.max(...lastDays) + (1 + AFTER_TRIP_DAYS) * DAY;
  return new Date(trip.updatedAt ?? 0).getTime() + UNDATED_DAYS * DAY;
}

/** Every guest who is still on a trip that keeps them. */
export async function keptGuestIds(): Promise<string[]> {
  const trips = await TripModel.find({ "collaborators.userId": /^guest_/ })
    .select("startDate endDate days updatedAt collaborators.userId")
    .lean();
  const ids = trips
    .filter((t: any) => keepsGuestsUntil(t) > Date.now())
    .flatMap((t: any) => t.collaborators.map((c: any) => String(c.userId)));
  return [...new Set(ids)].filter((id) => id.startsWith("guest_"));
}
