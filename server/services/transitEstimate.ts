// Rough round-trip cost of getting from the trip's origin to its destination,
// shown in the Budget tab as "Getting there & back (estimate)".
// Free services only: Nominatim for coordinates, Frankfurter for currency.

import { config } from "../config";
import { TripModel } from "@shared/schema";
import { socketService } from "./SocketService";
import { CITIES_COORD_MAP } from "../AiUtilitiesService";
import { placesOf } from "@shared/places";
import { isListedCity, type CostInputs, type Fares } from "@shared/tripCost";

// INR per person, one way: [base, per km]. Rough Indian fares (3AC train,
// AC sleeper bus, economy flight). Car is per vehicle (fuel + tolls), 4 seats.
const FARES: Record<string, [number, number]> = {
  flight: [2000, 4.5],
  train: [200, 1.5],
  bus: [100, 1.5],
};
const CAR_PER_KM = 9;

export function haversineKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** The Andamans and Lakshadweep: no road or railway goes there. */
const onIsland = (p: { lat: number; lon: number }) =>
  (p.lon > 91.5 && p.lat < 15) || (p.lon > 71 && p.lon < 74.2 && p.lat < 12.6);

/** Only by air, so there's no cheaper train or bus to offer. */
const mustFly = (
  a: { lat: number; lon: number; india?: boolean },
  b: { lat: number; lon: number; india?: boolean },
) => onIsland(a) !== onIsland(b);

/** Planner never asks for a mode, so pick the usual one for the distance. */
export function pickMode(km: number, mode?: string, international?: boolean): string {
  if (mode && (Object.hasOwn(FARES, mode) || mode === "car")) return mode;
  if (international || km > 1000) return "flight";
  return km > 300 ? "train" : "bus";
}

/** Round trip for the whole group, in INR. Same-city trips cost nothing here. */
export function estimateTransitINR(
  km: number,
  groupSize: number,
  mode?: string,
  international?: boolean,
): number {
  if (!Number.isFinite(km) || km < 30) return 0;
  const people = Math.max(1, Math.floor(groupSize) || 1);
  const picked = pickMode(km, mode, international);
  const oneWay =
    picked === "car"
      ? CAR_PER_KM * km * Math.ceil(people / 4)
      : (FARES[picked][0] + FARES[picked][1] * km) * people;
  return Math.round(oneWay * 2);
}

/** Fares for a trip cost: the usual way for the distance, and the cheapest. */
function faresFor(km: number, people: number, mode?: string, international?: boolean): Fares {
  const fare = (m?: string) => ({
    mode: pickMode(km, m, international),
    total: estimateTransitINR(km, people, m, international),
  });
  const usual = fare(mode);
  // A way they picked themselves, or a flight from abroad, isn't ours to swap.
  if (international || (mode && usual.mode === mode)) return { usual, cheapest: usual };
  const cheapest = [usual, fare("train"), fare("bus")].reduce((a, b) =>
    b.total < a.total ? b : a,
  );
  return { usual, cheapest };
}

// Nominatim allows 1 request/second per app. Background jobs that call it
// (this estimate, the activity-coords backfill) queue here so together they
// stay under that. ponytail: per-process only, fine on one Render instance.
const LOOKUP_MS = 6000; // one stuck lookup must not hold up everyone behind it
let nominatimQueue: Promise<unknown> = Promise.resolve();
export function nominatimSearch(q: string): Promise<Response> {
  const run = nominatimQueue.then(() =>
    fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
      { headers: { "User-Agent": config.USER_AGENT }, signal: AbortSignal.timeout(LOOKUP_MS) },
    ),
  );
  nominatimQueue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
  return run;
}

type Coords = { lat: number; lon: number; india: boolean; radiusKm?: number };

/** From the middle to a corner of the place's own box, so a state counts as bigger than a town. */
function radiusOf(lat: number, lon: number, cornerLat: unknown, cornerLon: unknown) {
  const corner = { lat: Number(cornerLat), lon: Number(cornerLon) };
  const km = haversineKm({ lat, lon }, corner);
  return cornerLat != null && cornerLon != null && Number.isFinite(km) ? { radiusKm: km } : {};
}

// Fallback when Nominatim refuses Render's shared IP (seen live 2026-11-03)
// or finds nothing: Photon is another free OSM geocoder on a separate host.
async function photon(q: string): Promise<Coords | null> {
  const res = await fetch(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(q)}`, {
    headers: { "User-Agent": "TripMate/2.0.0" },
    signal: AbortSignal.timeout(LOOKUP_MS),
  });
  if (!res.ok) throw new Error(`photon ${res.status}`);
  const hit = (await res.json())?.features?.[0];
  const [lon, lat] = hit?.geometry?.coordinates ?? [];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const [west, north] = hit.properties?.extent ?? [];
  return {
    lat,
    lon,
    india: hit.properties?.countrycode === "IN",
    ...radiusOf(lat, lon, north, west),
  };
}

// The planner form, the draft and the saved trip all ask about the same places.
// ponytail: cleared when it grows past 1000 names; fine at this scale.
const geocoded = new Map<string, Coords>();

/** Known city table, then Nominatim, then Photon. Throws only if both services fail. */
export async function geocode(q: string): Promise<Coords | null> {
  const name = q.trim().toLowerCase();
  const seen = geocoded.get(name);
  if (seen) return seen;
  const found = await lookUp(q);
  if (geocoded.size > 1000) geocoded.clear();
  if (found) geocoded.set(name, found);
  return found;
}

async function lookUp(q: string): Promise<Coords | null> {
  const city = q.split(",")[0].trim().toLowerCase();
  // "Hyderabad, Sindh, Pakistan" isn't the Hyderabad in our table.
  const namesake = isListedCity(city) && !isListedCity(q);
  if (Object.hasOwn(CITIES_COORD_MAP, city) && !namesake) {
    return { ...CITIES_COORD_MAP[city], india: isListedCity(city) };
  }
  try {
    const res = await nominatimSearch(q);
    if (res.ok) {
      const [hit] = (await res.json()) as any[];
      if (hit) {
        return {
          lat: Number(hit.lat),
          lon: Number(hit.lon),
          india: /(^|,)\s*India$/i.test(String(hit.display_name || "")),
          ...radiusOf(Number(hit.lat), Number(hit.lon), hit.boundingbox?.[0], hit.boundingbox?.[2]),
        };
      }
    }
  } catch {
    // fall through to Photon
  }
  return photon(q);
}

async function inrTo(currency: string): Promise<number> {
  if (currency === "INR") return 1;
  const res = await fetch(`https://api.frankfurter.app/latest?from=INR&to=${currency}`, {
    signal: AbortSignal.timeout(LOOKUP_MS),
  });
  if (res.status === 404 || res.status === 422) return 0;
  if (!res.ok) throw new Error(`frankfurter ${res.status}`);
  const rate = (await res.json())?.rates?.[currency];
  return rate || 0; // currency Frankfurter doesn't cover: no estimate
}

/**
 * What the shared trip-cost calculation needs to know about a trip. Null when we
 * have no checked prices for it: the place is outside India or can't be found.
 * Throws when a lookup failed, which says nothing about the place.
 */
export async function getCostInputs(t: {
  origin?: string;
  destination: string;
  days: number;
  people: number;
  budget?: number;
  currency?: string;
  mode?: string;
}): Promise<CostInputs | null> {
  const currency = (t.currency || "INR").toUpperCase();
  const [to, from, fx] = await Promise.all([
    geocode(t.destination).catch((err) => {
      if (isListedCity(t.destination)) return null;
      throw err;
    }),
    t.origin ? geocode(t.origin).catch(() => null) : null,
    inrTo(currency),
  ]);
  if (!(isListedCity(t.destination) || to?.india) || !fx) return null;
  return {
    destination: t.destination,
    days: t.days,
    people: t.people,
    budget: t.budget || undefined,
    currency,
    fx,
    fares:
      from && to
        ? faresFor(haversineKm(from, to), t.people, t.mode, !from.india || mustFly(from, to))
        : null,
  };
}

const inFlight = new Set<string>();
// Trip views call this while the field is unset; after a network failure,
// wait before trying again instead of retrying on every view.
const lastFailure = new Map<string, number>();
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * Compute and store trip.transitEstimate (in the trip's currency) if it is
 * still unset. A place that doesn't geocode stores 0 so it isn't retried;
 * a network failure stores nothing and is retried after RETRY_AFTER_MS.
 */
export async function refreshTransitEstimate(tripId: string): Promise<void> {
  if (inFlight.has(tripId)) return;
  if (Date.now() - (lastFailure.get(tripId) || 0) < RETRY_AFTER_MS) return;
  inFlight.add(tripId);
  try {
    const trip = await TripModel.findById(tripId).lean();
    if (!trip || !trip.origin || trip.transitEstimate !== undefined) return;
    const from = await geocode(trip.origin);
    const to = await geocode(trip.destination);
    // Several cities: there to the first, and home from the last.
    const cities = placesOf(trip);
    const last = cities.length > 1 ? await geocode(cities[cities.length - 1].name) : to;
    let amount = 0;
    if (from && to && last) {
      const andBack = (p: typeof to) =>
        estimateTransitINR(
          haversineKm(from, p),
          trip.groupSize,
          trip.transportMode,
          trip.isInternational || mustFly(from, p),
        );
      const inr = last === to ? andBack(to) : Math.round((andBack(to) + andBack(last)) / 2);
      if (inr > 0) amount = Math.round(inr * (await inrTo((trip.currency || "INR").toUpperCase())));
    }
    // Only fill if still unset and the route inputs haven't changed meanwhile.
    const updated = await TripModel.findOneAndUpdate(
      {
        _id: tripId,
        transitEstimate: { $exists: false },
        origin: trip.origin,
        destination: trip.destination,
        // $eq: a bare list here would match any one city in it.
        places: trip.places ? { $eq: trip.places } : { $exists: false },
        currency: trip.currency,
        groupSize: trip.groupSize,
        transportMode: trip.transportMode,
        isInternational: trip.isInternational,
      },
      { $set: { transitEstimate: amount } },
      // Background fill, not a trip edit: leave updatedAt alone.
      { returnDocument: "after", timestamps: false },
    );
    if (updated) socketService.broadcastMutation(tripId, { type: "trip-refreshed", data: updated });
    lastFailure.delete(tripId);
  } catch (err) {
    // ponytail: pruned when it grows past 1000 trips; fine at this scale.
    if (lastFailure.size > 1000) lastFailure.clear();
    lastFailure.set(tripId, Date.now());
    console.warn(`[transitEstimate] Failed for trip ${tripId}:`, (err as Error).message);
  } finally {
    inFlight.delete(tripId);
  }
}
