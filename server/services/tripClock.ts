// Whose clock a notification goes by. Before a trip each person's own, from day 1
// the destination's, and their own again once it's over. Phones hear from us from
// 8am to 8pm on that clock, and "tomorrow" means tomorrow on it.
import { TripModel, UserModel } from "@shared/schema";

// Used when the lookup fails, and tried again next time.
const FALLBACK = "Asia/Kolkata";

type ZonedTrip = {
  _id: any;
  destination: string;
  itinerary?: any;
  timeZone?: { place: string; name: string } | null;
  startDate?: Date | string | null;
  days?: number;
};

const DAY_MS = 86_400_000;

/** Days from `today` (midnight UTC, like a trip's own dates) until a date. */
export const daysUntil = (date: Date | string, today: number) =>
  Math.floor(new Date(date).getTime() / DAY_MS) - today / DAY_MS;

/** Keeps the time zone someone's device says it's in, if it's a real one. */
export async function keepZone(userId: string, zone?: string) {
  if (!zone || zone.length > 64) return;
  try {
    localClock(zone, new Date());
  } catch {
    return;
  }
  await UserModel.updateOne(
    { _id: userId, timeZone: { $ne: zone } },
    { $set: { timeZone: zone } },
    { timestamps: false },
  );
}

/** Someone's own time zone, for news that isn't about a trip they're on. */
export const homeZone = async (userId: string) =>
  (await UserModel.findById(userId).select("timeZone").lean())?.timeZone ?? FALLBACK;

/** Their own time zone, or the destination's if their device hasn't said. */
export async function ownZone(trip: ZonedTrip, userId: string): Promise<string> {
  const person = await UserModel.findById(userId).select("timeZone").lean();
  return person?.timeZone ?? (await tripZone(trip));
}

/** Today's date where someone's device is, as YYYY-MM-DD. India's until it has said. */
export async function todayFor(userId: string, now = new Date()): Promise<string> {
  const person = await UserModel.findById(userId)
    .select("timeZone")
    .lean()
    .catch(() => null);
  const { day } = localClock(person?.timeZone ?? FALLBACK, now);
  return new Date(day).toISOString().slice(0, 10);
}

/** The time zone to reach someone by about this trip, now. */
export async function zoneFor(trip: ZonedTrip, userId: string, now: Date): Promise<string> {
  if (trip.startDate) {
    const there = await tripZone(trip);
    const started = -daysUntil(trip.startDate, localClock(there, now).day);
    if (started >= 0 && started < (trip.days || 1)) return there;
  }
  return ownZone(trip, userId);
}

/** Where the trip's first stop with a location is, as "lat,lon". */
export function firstSpot(trip: { itinerary?: any }): string | null {
  for (const day of Array.isArray(trip.itinerary) ? trip.itinerary : []) {
    for (const a of day?.activities ?? []) {
      const lon = a?.lon ?? a?.lng;
      if (typeof a?.lat === "number" && typeof lon === "number" && (a.lat || lon)) {
        return `${a.lat},${lon}`;
      }
    }
  }
  return null;
}

async function ask(url: string): Promise<any> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`time zone lookup ${res.status}`);
  return res.json();
}

async function lookUp(trip: ZonedTrip): Promise<string | undefined> {
  const spot = firstSpot(trip);
  if (spot) {
    const [lat, lon] = spot.split(",");
    const at = await ask(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto`,
    );
    return at.timezone;
  }
  // ponytail: a name alone can mean several towns. Any stop with a location settles it.
  const [name, ...rest] = trip.destination.split(",").map((s) => s.trim().toLowerCase());
  const { results = [] } = await ask(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=en`,
  );
  const same = results.filter((r: any) => r.name?.toLowerCase() === name);
  const found =
    same.find((r: any) => rest.includes(String(r.country).toLowerCase())) ??
    same.find((r: any) => r.country_code === "IN") ??
    same[0];
  return found?.timezone;
}

/** The destination's time zone, looked up once and kept with the trip. */
export async function tripZone(trip: ZonedTrip): Promise<string> {
  if (trip.timeZone?.place === trip.destination) return trip.timeZone.name;
  try {
    const name = await lookUp(trip);
    if (!name) return FALLBACK;
    localClock(name, new Date()); // throws on a name this server doesn't know
    await TripModel.updateOne(
      { _id: trip._id },
      { $set: { timeZone: { place: trip.destination, name } } },
      { timestamps: false },
    );
    return name;
  } catch (e: any) {
    console.warn("[tripClock] time zone not found, using India's:", e?.message);
    return FALLBACK;
  }
}

/** The date there, as midnight UTC like a trip's own dates, and the hour. */
export function localClock(zone: string, now: Date): { day: number; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  );
  return { day: Date.UTC(parts.year, parts.month - 1, parts.day), hour: parts.hour };
}

export const isDaytime = (zone: string, now: Date) => {
  const { hour } = localClock(zone, now);
  return hour >= 8 && hour < 20;
};
