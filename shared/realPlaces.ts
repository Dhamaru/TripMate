// Keeps invented places out of a plan. Used by all three planners.

// Names that mean "somewhere like this", not a place anyone could go to.
const STAND_INS = new Set(
  `accommodation|activity|breakfast|brunch|cafe|central park|check in|check out|city center|city centre
  |city museum|city park|dinner|grand temple|historic city center|historic city centre|historic site
  |hotel|local cafe|local market|local restaurant|local spot|lunch|market|museum|nearby restaurant|park
  |restaurant|return to accommodation|return to hotel|scenic viewpoint|sightseeing|site|stop|temple
  |tourist spot|unknown|viewpoint|wake up`
    .split("|")
    .map((s) => s.trim()),
);
// The same words are a real park here.
const REAL_CENTRAL_PARK = /new york|manhattan|jaipur|kolkata|gurugram|gurgaon/i;

export function isStandIn(name: string | undefined, destination = ""): boolean {
  const plain = String(name || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "");
  if (plain === "central park" && REAL_CENTRAL_PARK.test(destination)) return false;
  return !plain || STAND_INS.has(plain);
}

interface Day {
  activities?: { title?: string; placeName?: string }[];
}

/** Take out stops that name no real place, and say so when that leaves the plan short. */
export function dropStandIns<
  T extends { destination?: string; itinerary?: Day[]; fewPlaces?: boolean },
>(plan: T): T {
  for (const day of plan.itinerary || []) {
    if (!Array.isArray(day.activities)) continue;
    const real = day.activities.filter((a) => !isStandIn(a.placeName || a.title, plan.destination));
    if (real.length < day.activities.length) plan.fewPlaces = true;
    day.activities = real;
  }
  return plan;
}

/**
 * Share a list out over the days, in order and never twice: 5 places over 3
 * days come back as 1, 2, 2. At most `perDay` each, so spares are left out.
 */
export function spreadOver<T>(items: T[], days: number, perDay: number): T[][] {
  const used = items.slice(0, days * perDay);
  const cut = (i: number) => Math.floor((i * used.length) / days);
  return Array.from({ length: days }, (_, i) => used.slice(cut(i), cut(i + 1)));
}

interface Located {
  lat?: number;
  lon?: number;
}
interface LegStop extends Located {
  title?: string;
  placeName?: string;
  routeFromPrevious?: unknown;
}

type Point = { lat: number; lon: number };

export function kmBetween(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const onMap = <T extends Located>(p?: T): p is T & Point =>
  Number.isFinite(p?.lat) && Number.isFinite(p?.lon);

/**
 * How far each stop is from the one before, estimated in a straight line from
 * where the two are. A stop we couldn't find on the map gets no leg, and neither
 * does the first of the day: we don't know where anyone is sleeping.
 */
export function addLegs(stops: LegStop[]) {
  stops.forEach((to, i) => {
    delete to.routeFromPrevious;
    const from = stops[i - 1];
    if (!onMap(from) || !onMap(to)) return;
    const km = kmBetween(from, to);
    const walk = km < 0.8;
    to.routeFromPrevious = {
      mode: walk ? "walk" : "taxi",
      distance_km: Math.round(km * 100) / 100,
      // 5 km/h on foot; 30 km/h in town, plus 15 minutes to find a ride and park.
      travel_time_minutes: Math.max(1, Math.round((km / (walk ? 5 : 30)) * 60 + (walk ? 0 : 15))),
      from: from.title || from.placeName,
      to: to.title || to.placeName,
    };
  });
}
