import { keptWeather, openMeteoUrl, readOpenMeteo, type Spot, type Weather } from "@shared/weather";
import { apiRequest } from "@/lib/queryClient";

export type { Weather };

const KEY = "weatherWidgetCacheV2";
const FRESH_MS = 10 * 60_000;

function readAll(): Record<string, Weather> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function keep(key: string, weather: Weather) {
  try {
    const newest = Object.entries({ ...readAll(), [key]: weather })
      .sort(([, a], [, b]) => String(b.asOf).localeCompare(String(a.asOf)))
      .slice(0, 20);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(newest)));
  } catch {
    // Full or blocked storage only costs us the copy for later.
  }
}

/**
 * The weather at a place. Our server asks first. When no service will answer it, this
 * device asks Open-Meteo itself, and after that it's the last good forecast, marked
 * `kept`. Throws when there is nothing true to show.
 */
export async function fetchWeather(where: string | Spot): Promise<Weather> {
  const byName = typeof where === "string";
  const key = byName ? where.trim().toLowerCase() : `${where.lat},${where.lon}`;
  const last = readAll()[key];
  if (last && Date.now() - Date.parse(last.asOf) < FRESH_MS) return last;

  let at: Spot | null = byName ? null : where;
  let kept = last ? keptWeather(last) : null;
  let failure: unknown;
  try {
    const query = byName
      ? `location=${encodeURIComponent(where)}`
      : `lat=${where.lat}&lon=${where.lon}`;
    const res = await apiRequest("GET", `/api/v1/weather?${query}`);
    const body = await res.json();
    if (res.ok && !body.kept) {
      if (body.asOf) keep(key, body);
      return body;
    }
    if (res.ok && (!kept || body.asOf > kept.asOf)) kept = body;
    at ??= body?.at ?? null;
    failure = new Error(`weather ${res.status}`);
  } catch (err) {
    failure = err;
  }
  if (at) {
    try {
      const res = await fetch(openMeteoUrl(at), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
      const weather = readOpenMeteo(await res.json());
      keep(key, weather);
      return weather;
    } catch (err) {
      failure = err;
    }
  }
  if (kept) return kept;
  throw failure;
}

/** "2:05 pm on 27 December", for a forecast that isn't from just now. "" when it is. */
export function keptSince(weather: Partial<Weather> | null | undefined): string {
  if (!weather?.kept || !weather.asOf) return "";
  const at = new Date(weather.asOf);
  const time = at.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return `${time} on ${at.toLocaleDateString("en-IN", { day: "numeric", month: "long" })}`;
}
