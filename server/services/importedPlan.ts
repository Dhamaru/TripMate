import { DAYS_MAX } from "@shared/constants";

const dateOf = (v: unknown) => {
  const s = typeof v === "string" ? v.slice(0, 10) : "";
  return /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) ? s : undefined;
};
/** "₹1,500" and "15.5" are numbers too. */
const numberOf = (v: unknown) => {
  const n = typeof v === "string" ? parseFloat(v.replace(/[^\d.-]/g, "")) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const NUMBERS = ["cost", "entryFee", "duration_minutes", "travelTimeFromPreviousMinutes"];
const TEXTS = ["id", "time", "title", "placeName", "location", "address", "notes"];
/** Without the empty fields: the model is told to write null, and saving refuses it. */
const filled = (o: Record<string, any>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== "null"));

function tidyStop(raw: Record<string, any>) {
  const stop: Record<string, any> = filled(raw);
  for (const k of NUMBERS) {
    const n = numberOf(stop[k]);
    if (n !== undefined && n >= 0) stop[k] = n;
    else delete stop[k];
  }
  for (const k of TEXTS) if (k in stop) stop[k] = String(stop[k]);
  const lat = numberOf(stop.lat);
  const lon = numberOf(stop.lon);
  delete stop.lat;
  delete stop.lon;
  // 0,0 is "I don't know", in the sea off Africa. Without a pin the stop gets looked up.
  if (lat && lon && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) Object.assign(stop, { lat, lon });
  return stop;
}

/** What a model read from a pasted plan, in a shape a trip can be saved from. Null if there is no plan. */
export function tidyImportedPlan(raw: any): any {
  const isObject = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  if (!isObject(raw) || !Array.isArray(raw.itinerary)) return null;
  const itinerary = raw.itinerary
    .filter(isObject)
    .slice(0, DAYS_MAX)
    .map((day: any, i: number) => {
      const { date, ...rest } = filled(day);
      const on = dateOf(date);
      return {
        ...rest,
        day: i + 1,
        ...(on && { date: on }),
        activities: (Array.isArray(day.activities) ? day.activities : [])
          .filter(isObject)
          .map(tidyStop),
      };
    });
  if (!itinerary.length) return null;
  const { startDate, ...rest } = filled(raw);
  const start = dateOf(startDate);
  const dayMs = 24 * 60 * 60 * 1000;
  return {
    ...rest,
    destination: typeof raw.destination === "string" ? raw.destination.trim() : "",
    // A year long gone is a guess, not a date anyone wrote for this trip.
    ...(start && Date.parse(start) >= Date.now() - dayMs && { startDate: start }),
    days: itinerary.length,
    itinerary,
  };
}
