import { PLACES_MAX } from "./constants";
import { isTravel, type PlannedStop } from "./planned";

/** One of the cities on a trip, in the order they're visited. */
export interface Place {
  id: string;
  name: string;
  /** Whole days, the day of arrival included. */
  days: number;
  /** Getting here from the city before, for everyone, in the trip's currency. Unset: not known yet. */
  fare?: number;
}
interface Stop extends PlannedStop {
  id?: string;
  title?: string;
  placeName?: string;
  userVotes?: object;
  routeFromPrevious?: unknown;
}
interface Day {
  activities?: Stop[];
  date?: unknown;
}
type Days = Day[];
export type Skipped = { dayIndex: number; activity: Stop }[];

/** A copy without one field. */
const without = <T extends object, K extends string>(from: T, key: K): Omit<T, K> => {
  const copy = { ...from };
  delete (copy as Record<string, unknown>)[key];
  return copy;
};

export interface PlacesTrip {
  destination: string;
  days: number;
  places?: Place[] | null;
  itinerary?: Days | null;
  voting?: { skipped?: Skipped } | null;
}

const daysOf = (trip: { itinerary?: Days | null }): Days =>
  Array.isArray(trip.itinerary) ? trip.itinerary : [];

/**
 * The cities of a trip. One for a trip with a single destination. The trip's own
 * destination and day count win if the list ever disagrees with them.
 */
export function placesOf(trip: Pick<PlacesTrip, "destination" | "days" | "places">): Place[] {
  const all = Math.max(1, Number(trip.days) || 1);
  const list = Array.isArray(trip.places) ? trip.places : [];
  if (list.length < 2) return [{ id: "first", name: trip.destination, days: all }];
  let rest = all;
  const cities: Place[] = [];
  for (const p of list) {
    if (rest < 1) break;
    const days = Math.min(Math.max(1, p.days), rest);
    // Field by field: spreading a Mongoose subdocument copies its insides, not its fields.
    cities.push({
      id: p.id,
      name: p.name,
      days,
      ...(p.fare === undefined || p.fare === null ? {} : { fare: p.fare }),
    });
    rest -= days;
  }
  cities[0].name = trip.destination;
  cities[cities.length - 1].days += rest;
  return cities;
}

export const hasCities = (trip: { places?: unknown }) =>
  Array.isArray(trip.places) && trip.places.length > 1;

/** Which days belong to which city. Different once a day number means another day. */
export const cityDays = (trip: Pick<PlacesTrip, "destination" | "days" | "places">) =>
  hasCities(trip)
    ? placesOf(trip)
        .map((p) => `${p.id}:${p.days}`)
        .join("|")
    : "";

/** Everything the Cities form shows, to tell whether a friend changed it since. */
export const citiesSeen = (
  trip: Pick<PlacesTrip, "destination" | "days" | "places"> & {
    currency?: string;
    groupSize?: unknown;
  },
) =>
  JSON.stringify([
    placesOf(trip).map((p) => [p.id, p.name, p.days, p.fare ?? null]),
    trip.currency || "INR",
    Number(trip.groupSize) || 1,
  ]);

/**
 * The cities of a pasted plan, from the city written on each day. A day without one
 * takes the city before. `others` are the ones past the limit: their days go to the last.
 */
export function placesFromDays(days: { location?: unknown }[]): {
  places: Omit<Place, "id">[];
  others: string[];
} {
  const names = days.map((d) =>
    typeof d?.location === "string" ? d.location.trim().slice(0, 200).trim() : "",
  );
  const places: Omit<Place, "id">[] = [];
  const others: string[] = [];
  let now = names.find(Boolean) ?? "";
  for (const name of names) {
    if (name) now = name;
    const last = places[places.length - 1];
    if (last && sameCity(last.name, now)) last.days++;
    else if (places.length < PLACES_MAX) places.push({ name: now, days: 1 });
    else {
      last.days++;
      if (!others.some((o) => sameCity(o, now))) others.push(now);
    }
  }
  return { places, others };
}

/** The city a day is in. `from` is set on the day you travel there. */
export function placeOn(
  trip: Pick<PlacesTrip, "destination" | "days" | "places">,
  dayIndex: number,
): Place & { from?: string } {
  const cities = placesOf(trip);
  let first = 0;
  for (let i = 0; i < cities.length; i++) {
    if (dayIndex < first + cities[i].days || i === cities.length - 1)
      return {
        ...cities[i],
        ...(i && dayIndex === first ? { from: cities[i - 1].name } : {}),
      };
    first += cities[i].days;
  }
  return cities[0];
}

/** Which day of the trip it is, from 0: the first before it starts, the last once it's over. */
export function dayToday(
  trip: { startDate?: Date | string | null; days?: number },
  now = new Date(),
): number {
  if (!trip.startDate) return 0;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const day = Math.floor((today - new Date(trip.startDate).getTime()) / 86_400_000);
  return Math.min(Math.max(0, day || 0), Math.max(0, (Number(trip.days) || 1) - 1));
}

type Dated = Pick<PlacesTrip, "destination" | "days" | "places"> & {
  startDate?: Date | string | null;
};

/** The city you're in today, or the first one while the trip is still ahead. */
export const cityToday = (trip: Dated, now?: Date) => placeOn(trip, dayToday(trip, now)).name;

/** Every city once, in order, however often the trip returns to it. */
export const cityNames = (trip: Pick<PlacesTrip, "destination" | "days" | "places">): string[] => {
  const names = placesOf(trip).map((p) => p.name);
  return names.filter((n, i) => names.findIndex((m) => sameCity(m, n)) === i);
};

/** "Agra", or "Jaipur to Agra" on the day you travel. Nothing for a trip to one place. */
export function cityLine(
  trip: Pick<PlacesTrip, "destination" | "days" | "places">,
  dayIndex: number,
) {
  if (!hasCities(trip)) return "";
  const { name, from } = placeOn(trip, dayIndex);
  return from ? `${short(from)} to ${short(name)}` : short(name);
}

/** Typed twice, with or without its accents, or picked with its country the second time. */
export const sameCity = (a: string, b: string) => {
  const [x, y] = [a, b].map((n) =>
    n
      .trim()
      .toLowerCase()
      .normalize("NFD")
      // Latin accents only: in Hindi and Tamil the marks are the vowels.
      .replace(/[\u0300-\u036f]/g, ""),
  );
  return x === y || (short(x) === short(y) && (!x.includes(",") || !y.includes(",")));
};

/** "Agra" for "Agra, Uttar Pradesh, India". */
export const short = (name: string) => name.split(",")[0].trim() || name;

/** "Jaipur, Agra, Delhi", or nothing for a trip to one place. */
export const routeLine = (trip: Pick<PlacesTrip, "destination" | "days" | "places">) =>
  hasCities(trip)
    ? placesOf(trip)
        .map((p) => short(p.name))
        .join(", ")
    : "";

/** A fare belongs to a journey between two cities: once either changes, it says nothing. */
export function keepFares(before: Place[], next: Place[]): Place[] {
  const leg = (list: Place[], i: number) => (i > 0 ? `${list[i - 1].id}>${list[i].id}` : "");
  const same = new Set(before.map((_, i) => leg(before, i)));
  const nameOf = new Map(before.map((p) => [p.id, p.name]));
  const renamed = (p: Place) => nameOf.has(p.id) && nameOf.get(p.id) !== p.name;
  return next.map((p, i) => {
    if (i && same.has(leg(next, i)) && !renamed(p) && !renamed(next[i - 1])) return p;
    return without(p, "fare");
  });
}

const travelPaid = (day: Day | undefined) =>
  (day?.activities ?? [])
    .filter((a) => a && isTravel(a))
    .reduce((sum, a) => sum + Math.max(0, Number(a.cost) || 0), 0);

/**
 * Each journey between cities, with what's known about its cost. A priced journey
 * among that day's stops is the same fare, so it's never counted twice.
 */
export function legsOf(trip: PlacesTrip) {
  const cities = placesOf(trip);
  let day = 0;
  return cities.flatMap((p, i) => {
    const arrives = day;
    day += p.days;
    if (!i) return [];
    const stops = travelPaid(daysOf(trip)[arrives]);
    return [{ to: p.name, from: cities[i - 1].name, dayIndex: arrives, fare: p.fare, stops }];
  });
}

/** The journeys nobody has put a fare on. */
export const missingFares = (trip: PlacesTrip) =>
  legsOf(trip).filter((l) => l.fare === undefined && !l.stops);

export interface LostStop {
  id?: string;
  title: string;
  votes: number;
  /** The city it was in, and the day it was on, counted from 1. */
  city: string;
  day: number;
  /** Where it goes if it's kept, counted from 1. */
  toDay: number;
  toCity: string;
}

/**
 * The trip after its cities change. Days move whole, with their stops and votes.
 * `lost` are the stops whose day is gone: "move" puts them on `toDay`, "delete" drops them.
 */
export function arrangePlaces(
  trip: PlacesTrip,
  next: Place[],
  stops: "move" | "delete" = "move",
): {
  places: Place[];
  days: number;
  itinerary: Days;
  skipped: Skipped | undefined;
  lost: LostStop[];
} {
  const before = placesOf(trip);
  const old = daysOf(trip);
  const places = next.map((p, i) => {
    const { fare, ...rest } = p;
    return i && fare !== undefined ? { ...rest, fare } : rest;
  });

  // Where each city's days started before, and start now.
  const starts = (list: Place[]) => {
    const at = new Map<string, number>();
    let day = 0;
    for (const p of list) {
      at.set(p.id, day);
      day += p.days;
    }
    return { at, total: day };
  };
  const was = starts(before);
  const now = starts(places);
  const total = now.total;
  const daysNow = new Map(places.map((p) => [p.id, p.days]));

  /** Every old day: where it goes, and whether that's its own new day or somebody else's. */
  const goes: { to: number; whole: boolean }[] = [];
  const lastOld = Math.max(old.length, was.total);
  for (let i = 0; i < lastOld; i++) {
    let c = before.length - 1;
    while (c > 0 && i < was.at.get(before[c].id)!) c--;
    const { id } = before[c];
    const offset = i - was.at.get(id)!;
    const start = now.at.get(id);
    if (start !== undefined) {
      const length = daysNow.get(id)!;
      goes.push({ to: start + Math.min(offset, length - 1), whole: offset < length });
      continue;
    }
    // The city is gone: its stops go to the end of the nearest one before it that stays.
    let near = c - 1;
    while (near >= 0 && !now.at.has(before[near].id)) near--;
    const keep = near >= 0 ? before[near].id : null;
    goes.push({ to: keep ? now.at.get(keep)! + daysNow.get(keep)! - 1 : 0, whole: false });
  }

  const itinerary: Days = Array.from({ length: old.length ? total : 0 }, () => ({
    activities: [],
  }));
  old.forEach((day, i) => {
    if (goes[i].whole) itinerary[goes[i].to] = { ...day, activities: [...(day?.activities ?? [])] };
  });
  const lost: LostStop[] = [];
  old.forEach((day, i) => {
    if (goes[i].whole) return;
    const { to } = goes[i];
    for (const a of day?.activities ?? []) {
      if (!a) continue;
      lost.push({
        id: a.id,
        title: a.title || a.placeName || "A stop",
        votes: Object.keys(a.userVotes ?? {}).length,
        city: placeOn(trip, i).name,
        day: i + 1,
        toDay: to + 1,
        toCity: placeOn({ destination: places[0].name, days: total, places }, to).name,
      });
      // It follows a different stop now, so the way there is another.
      if (stops === "move") itinerary[to].activities!.push(without(a, "routeFromPrevious"));
    }
  });
  // Numbers and dates belong to the position, not to the city.
  const numbered = itinerary.map((day, i) => {
    return {
      ...without(day, "date"),
      day: i + 1,
      dayIndex: i,
      ...(old[i]?.date ? { date: old[i].date } : {}),
    };
  });

  return {
    places,
    days: total,
    itinerary: numbered,
    skipped: trip.voting?.skipped?.map((s) => ({ ...s, dayIndex: goes[s.dayIndex]?.to ?? 0 })),
    lost,
  };
}
