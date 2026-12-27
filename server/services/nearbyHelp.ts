// Hospitals, police, pharmacies and embassies around a point, and which country's
// emergency numbers apply. A lookup that was refused, timed out or never got
// through is reported in `failed`: it must never look like "there's nothing here".
//
// Not counted against the daily Google ceiling (billedQuota), so nobody is refused
// a hospital because of it. The routes that call this are rate limited instead.

import { config } from "../config";
import { geocode, haversineKm } from "./transitEstimate";

export type HelpKind = "hospital" | "police" | "pharmacy" | "embassy";

export interface HelpPlace {
  id: string;
  name: string;
  type: HelpKind;
  address: string;
  coordinates: { lat: number; lon: number };
}

export interface NearbyHelp {
  services: HelpPlace[];
  /** What couldn't be looked up. Empty means every answer really came back. */
  failed: HelpKind[];
  /** "DEFAULT" when it isn't known. */
  countryCode: string;
}

type Point = { lat: number; lon: number };

const SEARCH: Record<HelpKind, { ask: string; radii: number[] }> = {
  // A village can be further than 5 km from the nearest hospital or police station.
  hospital: { ask: "type=hospital", radii: [5000, 25000] },
  police: { ask: "type=police", radii: [5000, 25000] },
  pharmacy: { ask: "type=pharmacy", radii: [5000] },
  embassy: { ask: "keyword=embassy%20consulate", radii: [5000] },
};
const KINDS = Object.keys(SEARCH) as HelpKind[];
const PER_KIND = 6;
const KEEP_MS = 60 * 60_000;

/** Google lists travel agents as embassies and health universities as hospitals. */
function isReal(kind: HelpKind, name: string): boolean {
  if (kind === "embassy") {
    return /embassy|consulate|high commission|consular/i.test(name) && !/visa|travel/i.test(name);
  }
  if (kind === "hospital") return !/university of health/i.test(name);
  return true;
}

/** Throws unless Google really answered. */
async function askGoogle(kind: HelpKind, at: Point, radius: number): Promise<HelpPlace[]> {
  if (!config.GOOGLE_API_KEY) throw new Error("no key");
  const res = await fetch(
    `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${at.lat},${at.lon}` +
      `&${SEARCH[kind].ask}&radius=${radius}&key=${config.GOOGLE_API_KEY}`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: any = await res.json();
  // A refusal is a normal 200 with an empty list: only `status` tells it apart
  // from a place that has nothing.
  if (body?.status !== "OK" && body?.status !== "ZERO_RESULTS") {
    throw new Error(String(body?.status ?? "no status"));
  }
  return (body.results ?? [])
    .map((r: any) => ({
      id: String(r.place_id ?? r.name),
      name: String(r.name ?? ""),
      type: kind,
      address: String(r.vicinity ?? r.formatted_address ?? ""),
      coordinates: { lat: r.geometry?.location?.lat, lon: r.geometry?.location?.lng },
    }))
    .filter(
      (p: HelpPlace) =>
        p.name &&
        isReal(kind, p.name) &&
        Number.isFinite(p.coordinates.lat) &&
        Number.isFinite(p.coordinates.lon) &&
        haversineKm(at, p.coordinates) <= radius / 1000,
    )
    .sort(
      (a: HelpPlace, b: HelpPlace) =>
        haversineKm(at, a.coordinates) - haversineKm(at, b.coordinates),
    )
    .slice(0, PER_KIND);
}

async function look(kind: HelpKind, at: Point): Promise<HelpPlace[]> {
  for (const radius of SEARCH[kind].radii) {
    const found = await askGoogle(kind, at, radius);
    if (found.length) return found;
  }
  return [];
}

async function countryAt({ lat, lon }: Point): Promise<string> {
  const services: [string, (body: any) => unknown][] = [
    [
      `https://nominatim.openstreetmap.org/reverse?format=json&zoom=5&lat=${lat}&lon=${lon}`,
      (body) => body?.address?.country_code,
    ],
    // Nominatim refuses Render's shared address now and then.
    [
      `https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`,
      (body) => body?.features?.[0]?.properties?.countrycode,
    ],
  ];
  for (const [url, read] of services) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": config.USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      const code = res.ok ? String(read(await res.json()) ?? "").toUpperCase() : "";
      if (/^[A-Z]{2}$/.test(code)) return code;
    } catch {
      // try the next one
    }
  }
  return "DEFAULT";
}

// ponytail: per process and cleared when it passes 500 places; fine at this scale.
const kept = new Map<string, { until: number; help: NearbyHelp }>();
export const forgetNearbyHelp = () => kept.clear();

/** `where` is "lat,lon" or a place name. */
export async function findNearbyHelp(where: string): Promise<NearbyHelp> {
  const key = where.trim().toLowerCase();
  const saved = kept.get(key);
  if (saved && saved.until > Date.now()) return saved.help;

  const pair = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/.exec(key);
  let at: Point | null = pair && { lat: Number(pair[1]), lon: Number(pair[2]) };
  if (!at) {
    at = await geocode(where).catch((err) => {
      console.warn(`[nearbyHelp] couldn't place the search: ${err?.message}`);
      return null;
    });
  }
  // Not knowing where to look isn't an answer either.
  if (!at) return { services: [], failed: [...KINDS], countryCode: "DEFAULT" };

  const point = at;
  const failed: HelpKind[] = [];
  const [countryCode, ...lists] = await Promise.all([
    countryAt(point),
    ...KINDS.map((kind) =>
      look(kind, point).catch((err) => {
        failed.push(kind);
        // The status is the whole diagnosis. No place, no key, no person.
        console.warn(`[nearbyHelp] ${kind} lookup failed: ${err?.name} ${err?.message}`);
        return [] as HelpPlace[];
      }),
    ),
  ]);
  const help = { services: lists.flat(), failed, countryCode };
  if (help.services.length && !failed.length && countryCode !== "DEFAULT") {
    if (kept.size > 500) kept.clear();
    kept.set(key, { until: Date.now() + KEEP_MS, help });
  }
  return help;
}
