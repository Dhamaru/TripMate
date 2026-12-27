// Live directions and place suggestions from openrouteservice (by HeiGIT, on
// OpenStreetMap data). Browsers ask our server, never the service itself: the key
// stays here, and the service sees our address and bare coordinates, not a person.
import { config } from "../config";

// api.openrouteservice.org, still in many guides, was switched off in November 2026.
const DIRECTIONS = "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson";
const PLACES = "https://api.heigit.org/pelias/v1";

/** Why there's no answer. The status says which: 422 no road, 429 busy, 503 no key, 502 no reply. */
export class OrsError extends Error {
  constructor(
    message: string,
    readonly status: 422 | 429 | 502 | 503,
  ) {
    super(message);
  }
}

export interface Point {
  lat: number;
  lon: number;
}

async function ask(url: string, body?: unknown) {
  if (!config.ORS_API_KEY) throw new OrsError("Live directions aren't set up yet", 503);
  let res: Response;
  try {
    res = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: { Authorization: config.ORS_API_KEY, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new OrsError("The directions service didn't answer", 502);
  }
  if (res.ok) return res.json();
  const said = await res.json().catch(() => null);
  // Never the URL or the body: they hold where someone is.
  console.warn(`[openrouteservice] ${res.status} code ${said?.error?.code ?? "none"}`);
  if (res.status === 429) throw new OrsError("Too many people are asking right now", 429);
  if (res.status === 401 || res.status === 403)
    throw new OrsError("The directions service turned us away", 503);
  // 4xx for a route: no road near one end, no road between them, or too far.
  if (body && res.status < 500) throw new OrsError("There's no road route there", 422);
  throw new OrsError("The directions service didn't answer", 502);
}

export async function drivingRoute(from: Point, to: Point) {
  const json = await ask(DIRECTIONS, {
    coordinates: [
      [from.lon, from.lat],
      [to.lon, to.lat],
    ],
  });
  const route = json?.features?.[0];
  const line = (route?.geometry?.coordinates ?? []).map(([lon, lat]: number[]) => [lat, lon]);
  if (line.length < 2) throw new OrsError("There's no road route there", 422);
  const steps = (route.properties?.segments ?? []).flatMap((s: any) => s.steps ?? []);
  return {
    line: line as [number, number][],
    metres: Number(route.properties?.summary?.distance ?? 0),
    seconds: Number(route.properties?.summary?.duration ?? 0),
    /** `at` is where on the line you do it. */
    steps: steps.map((s: any) => ({
      text: String(s.instruction),
      seconds: Number(s.duration) || 0,
      at: Number(s.way_points?.[0]) || 0,
    })) as { text: string; seconds: number; at: number }[],
  };
}

// Which country a square of about 1 km is in. Everyone near you shares the answer.
const countries = new Map<string, { code: string; name: string } | null>();
async function countryAt({ lat, lon }: Point) {
  const key = `${lat},${lon}`;
  if (!countries.has(key)) {
    const json = await ask(`${PLACES}/reverse?point.lat=${lat}&point.lon=${lon}&size=1`);
    const p = json?.features?.[0]?.properties;
    if (countries.size > 5000) countries.clear();
    countries.set(key, p?.country_a ? { code: p.country_a, name: p.country ?? "" } : null);
  }
  return countries.get(key) ?? null;
}

const metresApart = (a: Point, b: Point) =>
  Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111_320;

/** Places matching what's typed so far: in the country `near` is in, nearest first. */
export async function suggestPlaces(text: string, near: Point | null) {
  // A 1 km square is enough to sort by, and says less about where someone is.
  const by = near && { lat: +near.lat.toFixed(2), lon: +near.lon.toFixed(2) };
  const country = by && (await countryAt(by));
  const q = new URLSearchParams({ text, size: "10" });
  if (by) {
    q.set("focus.point.lat", String(by.lat));
    q.set("focus.point.lon", String(by.lon));
  }
  if (country) q.set("boundary.country", country.code);
  const json = await ask(`${PLACES}/autocomplete?${q}`);
  const items = (json?.features ?? []).flatMap((f: any) => {
    const p = f.properties ?? {};
    const [lon, lat] = f.geometry?.coordinates ?? [];
    if (!p.name || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    const label = String(p.label ?? p.name);
    return {
      id: String(p.gid ?? `${lat},${lon}`),
      name: String(p.name),
      // The label opens with the name, which is already in bold above it.
      address: label.startsWith(`${p.name}, `) ? label.slice(p.name.length + 2) : label,
      display_name: label,
      location: { lat, lng: lon },
      /** A street or door number rather than somewhere with a name: may be a little off. */
      rough: ["address", "street", "postalcode"].includes(p.layer),
    };
  });
  const away = (i: { location: { lat: number; lng: number } }) =>
    near ? metresApart(near, { lat: i.location.lat, lon: i.location.lng }) : 0;
  items.sort((a: any, b: any) => away(a) - away(b));
  return { items: items.slice(0, 6), country: country?.name ?? "" };
}
