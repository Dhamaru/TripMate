import { sortByTime } from "@/components/room/RoomParts";

/** One stop as the maps need it. Slim enough to keep with a saved map. */
export interface MapStop {
  /** Tells stops apart, whatever they're called. */
  key: string;
  id?: string;
  name: string;
  time?: string;
  dayIndex: number;
  actIndex: number;
  /** Place in the day's visit order, counting stops we can't put on a map. */
  order: number;
  /** null when the stop has no location. */
  lat: number | null;
  lon: number | null;
}
export type PlacedStop = MapStop & { lat: number; lon: number };
export interface MapDay {
  /** YYYY-MM-DD, when the trip has dates. */
  date?: string;
  stops: MapStop[];
}

export const isPlaced = (s: MapStop): s is PlacedStop => s.lat !== null && s.lon !== null;

const isoDay = (value: unknown, plus = 0) => {
  const d = value ? new Date(value as string) : null;
  if (!d || Number.isNaN(d.getTime())) return undefined;
  d.setUTCDate(d.getUTCDate() + plus);
  return d.toISOString().slice(0, 10);
};

/** Each day's stops in the order they're visited. */
export function mapDays(itinerary: unknown, startDate?: string | Date): MapDay[] {
  return (Array.isArray(itinerary) ? itinerary : []).map((day: any, dayIndex) => {
    const activities: any[] = Array.isArray(day?.activities) ? day.activities : [];
    const stops = sortByTime(activities).map((act, i) => {
      const lat = Number(act.lat ?? act.latitude ?? act.coords?.lat);
      const lon = Number(act.lon ?? act.lng ?? act.longitude ?? act.coords?.lon);
      const placed = Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0;
      const actIndex = activities.indexOf(act);
      return {
        key: `${dayIndex}:${act.id ?? `#${actIndex}`}`,
        id: act.id,
        name: act.title || act.placeName || "A stop",
        time: act.time || undefined,
        dayIndex,
        actIndex,
        order: i + 1,
        lat: placed ? lat : null,
        lon: placed ? lon : null,
      };
    });
    return { date: isoDay(startDate, dayIndex) ?? isoDay(day?.date), stops };
  });
}

/** The day to open on: today's while you're on the trip, otherwise the first. */
export function openingDay(days: MapDay[], now = new Date()) {
  // The date where you are, which isn't always the date in UTC.
  const two = (n: number) => String(n).padStart(2, "0");
  const today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return Math.max(
    0,
    days.findIndex((d) => d.date === today),
  );
}

export const shortDate = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" })
    : "";

/** "Day 1, stop 2, 10:00 AM" */
export const stopLine = (s: MapStop) =>
  [`Day ${s.dayIndex + 1}`, `stop ${s.order}`, s.time ?? "any time"].join(", ");

/**
 * All dark enough for the pins' cream numbers. No blue: that's the dot for where
 * you are. They come round again after a week, so the D1, D2 on the pin is what
 * says which day it is.
 */
const DAY_INKS = ["#a3241c", "#27632f", "#673ab0", "#8a4600", "#0a5f66", "#9c2468", "#4b5563"];
export const dayInk = (dayIndex: number) => DAY_INKS[dayIndex % DAY_INKS.length];

export interface Pin {
  stops: PlacedStop[];
  lat: number;
  lon: number;
  /** On a pin for several stops too: "2, 3", or "D1, D2" with every day showing. */
  label: string;
  width: number;
  ink?: string;
}
export const PIN_HEIGHT = 36;
/** Air between two pins. */
const GAP = 3;

/** Where a spot is on a flat map of the world, in screen pixels at this zoom. */
export function worldPx(lat: number, lon: number, zoom: number, tile: number) {
  const size = tile * 2 ** zoom;
  const s = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * size,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size,
  };
}

/** 1, 2, 3, 5 is "1–3" and "5". */
function runs(numbers: number[], prefix: string) {
  const out: [number, number][] = [];
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last?.[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.flatMap(([a, b]) => {
    const [from, to] = [`${prefix}${a}`, `${prefix}${b}`];
    return a === b ? [from] : b === a + 1 ? [from, to] : [`${from}–${to}`];
  });
}

function pinFor(stops: PlacedStop[], everyDay: boolean): Pin {
  const said = runs(
    stops.map((s) => (everyDay ? s.dayIndex + 1 : s.order)),
    everyDay ? "D" : "",
  );
  const label = said.length > 3 ? `${stops.length} stops` : said.join(", ");
  const mean = (k: "lat" | "lon") => stops.reduce((n, s) => n + s[k], 0) / stops.length;
  return {
    stops,
    lat: mean("lat"),
    lon: mean("lon"),
    label,
    width: Math.max(32, 16 + label.length * 10),
    ink:
      everyDay && stops.every((s) => s.dayIndex === stops[0].dayIndex)
        ? dayInk(stops[0].dayIndex)
        : undefined,
  };
}

/**
 * A pin for each stop, with the ones that would cover each other at this zoom
 * joined into one that says which stops it holds.
 */
export function groupPins(
  stops: PlacedStop[],
  { zoom, tile, everyDay }: { zoom: number; tile: number; everyDay: boolean },
): Pin[] {
  const pins = stops.map((s) => pinFor([s], everyDay));
  const box = (p: Pin) => ({ ...worldPx(p.lat, p.lon, zoom, tile), w: p.width });
  // ponytail: every pair, again after each join. Fine for the 100 or so stops a trip has.
  for (let i = 0; i < pins.length; i++)
    for (let j = i + 1; j < pins.length; j++) {
      // The corner at the bottom left is the spot, so boxes start there.
      const [a, b] = [box(pins[i]), box(pins[j])];
      const apart =
        a.x + a.w + GAP <= b.x || b.x + b.w + GAP <= a.x || Math.abs(a.y - b.y) >= PIN_HEIGHT + GAP;
      if (apart) continue;
      const both = [...pins[i].stops, ...pins[j].stops].sort(
        (s, t) => s.dayIndex - t.dayIndex || s.order - t.order,
      );
      pins.splice(j, 1);
      pins[i] = pinFor(both, everyDay);
      // The new pin is wider and has moved, so check them all again.
      i = -1;
      break;
    }
  return pins;
}

/**
 * The nearest zoom from here on in at which this stop has a pin to itself, or
 * shares it only with stops on the very same spot.
 */
export function zoomAlone(
  stop: PlacedStop,
  stops: PlacedStop[],
  o: { zoom: number; max: number; tile: number; everyDay: boolean },
) {
  const spot = pinKey(stop.lat, stop.lon);
  for (let zoom = o.zoom; zoom <= o.max; zoom++) {
    const pin = groupPins(stops, { ...o, zoom }).find((p) => p.stops.includes(stop));
    if (pin?.stops.every((s) => pinKey(s.lat, s.lon) === spot)) return zoom;
  }
  return o.max;
}

export const pinName = (p: Pin) =>
  p.stops.length === 1
    ? `${p.stops[0].name}. ${stopLine(p.stops[0])}`
    : `${p.stops.length} stops close together: ${p.stops.map((s) => s.name).join(", ")}`;

/** Styles only: the label goes in as text. */
export function pinFace(p: Pin) {
  const el = document.createElement("span");
  el.className = `map-pin${p.stops.length > 1 || p.ink ? " map-pin-small" : ""}`;
  el.style.width = `${p.width}px`;
  if (p.ink) el.style.background = p.ink;
  el.textContent = p.label;
  return el;
}

export const pinKey = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`;
