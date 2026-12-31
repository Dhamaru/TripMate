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

const plainly = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// "Dinner at a popular local restaurant": only these words, so nowhere in particular.
const MEAL = /^((early|late|quick) )?(breakfast|brunch|lunch|dinner|supper)( (at|in))?\b/;
const KIND = /\b(restaurants?|cafe|eatery|dhaba|spot|place|attractions?|landmark|sightseeing)\b/;
const VAGUE = new Set(
  `a an the top rated best famous popular good nice traditional authentic local nearby roadside
  restaurant restaurants cafe eatery dhaba spot place tourist attraction attractions landmark
  sightseeing in near at of around town city center centre area`.split(/\s+/),
);

export function isStandIn(name: string | undefined, destination = ""): boolean {
  const plain = plainly(String(name || "")).replace(/^the /, "");
  if (plain === "central park" && REAL_CENTRAL_PARK.test(destination)) return false;
  if (!plain || STAND_INS.has(plain)) return true;
  const town = plainly(destination.split(",")[0]);
  const rest = plain.replace(MEAL, "").trim();
  const bare = town ? rest.replace(new RegExp(` (in|near|at|around) ${town}$`), "") : rest;
  return !bare || (KIND.test(bare) && bare.split(" ").every((w) => VAGUE.has(w)));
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
 * The furthest a stop may be from the destination, or from the rest of its day, in a
 * straight line. About four hours by road each way, the most a long day trip takes:
 * Delhi to Agra is 178 km. Beyond it, the map search has found somewhere else.
 */
export const DAY_TRIP_KM = 200;

/** Where a destination is. `radiusKm` is its own size, so a whole state or country fits. */
export interface Area extends Point {
  radiusKm?: number;
}
export const inReach = (p: Point, area?: Area | null) =>
  !area || kmBetween(p, area) <= DAY_TRIP_KM + (area.radiusKm || 0);

const GENERIC = new Set(
  "restaurant cafe hotel the and park museum temple market bar grill waterfall falls".split(" "),
);
const nameWords = (s: string) =>
  plainly(s.normalize("NFD").replace(/\p{M}/gu, ""))
    .split(" ")
    .filter((w) => w.length > 2 && !GENERIC.has(w));

/** Whether the map found the place we asked for, and not just something. */
export function sameName(asked: string, found: string, destination = ""): boolean {
  const town = new Set(nameWords(destination));
  const all = nameWords(asked);
  const own = all.filter((w) => !town.has(w));
  const words = own.length ? own : all;
  const got = new Set(nameWords(found));
  return words.length > 0 && words.filter((w) => got.has(w)).length / words.length >= 0.6;
}

/**
 * Picks one spot for each stop of a day so that none is out of the others' reach. Each
 * stop brings its possible spots, best first. A stop that can't be made to fit gets none.
 */
export function placeTogether<T extends Point>(options: T[][], home?: Point | null) {
  const at: (T | undefined)[] = options.map((o) => o[0]);
  const farFrom = (p: T, i: number) =>
    at.filter((q, j) => q && j !== i && kmBetween(p, q) > DAY_TRIP_KM).length;
  for (;;) {
    const far = at.map((p, i) => (p ? farFrom(p, i) : 0));
    if (!far.some(Boolean)) return at;
    // A nearer place with the same name comes before giving any up.
    const moved = far.some((n, i) => {
      const nearer = n > 0 && options[i].find((o) => farFrom(o, i) < n);
      if (nearer) at[i] = nearer;
      return nearer;
    });
    if (moved) continue;
    const away = (i: number) =>
      home
        ? kmBetween(at[i]!, home)
        : at.reduce((sum, q) => sum + (q ? kmBetween(at[i]!, q) : 0), 0);
    const worst = far
      .map((n, i) => ({ n, i }))
      .filter(({ n }) => n > 0)
      .sort((a, b) => b.n - a.n || away(b.i) - away(a.i))[0];
    at[worst.i] = undefined;
  }
}

/** Minutes by taxi: 30 km/h for the first 30 km, 50 past that, plus 15 to find a ride and park. */
export const taxiMinutes = (km: number) =>
  Math.round((Math.min(km, 30) / 30 + Math.max(km - 30, 0) / 50) * 60 + 15);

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
      travel_time_minutes: walk ? Math.max(1, Math.round((km / 5) * 60)) : taxiMinutes(km),
      from: from.title || from.placeName,
      to: to.title || to.placeName,
    };
  });
}
