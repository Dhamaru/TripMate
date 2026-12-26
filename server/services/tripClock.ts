// What time it is where a trip goes. Notifications about a trip reach phones from
// 8am to 8pm there, and "tomorrow" means tomorrow there.
import { TripModel } from "@shared/schema";

// Used when the lookup fails, and tried again next time.
const FALLBACK = "Asia/Kolkata";

type ZonedTrip = {
  _id: unknown;
  destination: string;
  itinerary?: any;
  timeZone?: { place: string; name: string } | null;
};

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
