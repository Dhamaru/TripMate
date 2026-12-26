// Google's terms let us keep a place's coordinates for 30 days at most. Where a
// stop's coordinates came from was never recorded, so once a trip is 25 days old
// each one not known to be OpenStreetMap's is looked up there and replaced.
// `osmPin` on a stop holds the coordinates found, so changing them undoes the mark.

import { TripModel } from "@shared/schema";
import { haversineKm, lookUp } from "./transitEstimate";

const DAY_MS = 24 * 60 * 60 * 1000;
const AFTER_DAYS = 25; // leaves five nights for lookups that fail
const MAX_KM = 25; // further than this is another place with the same name
const MAX_LOOKUPS = 400; // a night, at about one a second

/** Four decimals or fewer is the AI's own estimate; Google's have about seven. */
const isEstimate = (n: number) => Math.abs(n * 1e4 - Math.round(n * 1e4)) < 1e-6;

/** The stop's coordinates if they may be Google's, or null. */
export function mayBeGoogles(stop: any): { lat: number; lon: number } | null {
  const lat = stop?.lat ?? stop?.latitude;
  const lon = stop?.lon ?? stop?.longitude;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (isEstimate(lat) && isEstimate(lon)) return null;
  return stop.osmPin === `${lat},${lon}` ? null : { lat, lon };
}

/** Replace what may be Google's in old trips, and remove what OpenStreetMap doesn't have. */
export async function replaceOldStopCoords(): Promise<{ replaced: number; removed: number }> {
  const done = { replaced: 0, removed: 0 };
  let lookups = 0;
  let failedInARow = 0;
  const trips = TripModel.find({ createdAt: { $lt: new Date(Date.now() - AFTER_DAYS * DAY_MS) } })
    .select("destination itinerary")
    .lean()
    .cursor();
  for await (const trip of trips) {
    for (const stop of (trip.itinerary ?? []).flatMap((day: any) => day?.activities ?? [])) {
      const old = mayBeGoogles(stop);
      if (!old) continue;
      if (lookups++ >= MAX_LOOKUPS) return done;
      let found;
      try {
        found = await lookUp(
          `${stop.placeName || stop.location || stop.title}, ${trip.destination}`,
        );
        failedInARow = 0;
      } catch {
        // Both services are down: keep what's there and try again tomorrow.
        if (++failedInARow >= 5) return done;
        continue;
      }
      const near = found && haversineKm(old, found) <= MAX_KM ? found : null;
      const at = "itinerary.$[d].activities.$[a]";
      const res = await TripModel.updateOne(
        { _id: trip._id },
        {
          ...(near
            ? {
                $set: {
                  [`${at}.lat`]: near.lat,
                  [`${at}.lon`]: near.lon,
                  [`${at}.osmPin`]: `${near.lat},${near.lon}`,
                },
              }
            : {}),
          $unset: {
            [`${at}.latitude`]: "",
            [`${at}.longitude`]: "",
            ...(near ? {} : { [`${at}.lat`]: "", [`${at}.lon`]: "" }),
          },
        },
        {
          // Only if nobody has changed the stop meanwhile. Not a trip edit: updatedAt stays.
          arrayFilters: [
            { "d.activities": { $type: "array" } },
            {
              "a.id": stop.id ?? null,
              "a.title": stop.title ?? null,
              "a.lat": stop.lat ?? null,
              "a.latitude": stop.latitude ?? null,
            },
          ],
          timestamps: false,
        },
      );
      if (res.modifiedCount) done[near ? "replaced" : "removed"]++;
    }
  }
  return done;
}
