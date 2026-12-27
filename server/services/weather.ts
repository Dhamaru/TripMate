// The weather for the app's pages: OpenWeather when there's a key, then Open-Meteo.
// When neither answers, the last good forecast with the time it was read. Never a guess,
// and never a paid AI call.

import { config } from "../config";
import {
  clock12,
  keptWeather,
  openMeteoUrl,
  readOpenMeteo,
  type Spot,
  type Weather,
} from "@shared/weather";
import { geocode } from "./transitEstimate";

const FRESH_MS = 10 * 60_000;

async function ask(url: string): Promise<any> {
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** OpenWeather's answers: now, and every three hours for five days. */
export function readOpenWeather(now: any, next: any): Weather {
  if (typeof now?.main?.temp !== "number" || !now.weather?.[0]?.main) {
    throw new Error("no reading in the answer");
  }
  const offset = Number(now.timezone) || 0;
  const local = (unix: number) => new Date((unix + offset) * 1000).toISOString();
  const sun = (unix: unknown) =>
    typeof unix === "number" && unix > 0 ? clock12(local(unix).slice(11, 16)) : undefined;
  const days = new Map<string, { temps: number[]; skies: string[] }>();
  const add = (at: number, temps: number[], sky: string) => {
    const date = local(at).slice(0, 10);
    const day = days.get(date) ?? { temps: [], skies: [] };
    day.temps.push(...temps);
    day.skies.push(sky);
    days.set(date, day);
  };
  add(now.dt, [now.main.temp], now.weather[0].main);
  for (const slot of next?.list ?? []) {
    add(slot.dt, [slot.main.temp_max, slot.main.temp_min], slot.weather[0].main);
  }
  const usual = (skies: string[]) =>
    [...new Set(skies)].sort(
      (a, b) => skies.filter((s) => s === b).length - skies.filter((s) => s === a).length,
    )[0];
  return {
    source: "openweather",
    asOf: new Date().toISOString(),
    current: {
      temperature: Math.round(now.main.temp),
      condition: now.weather[0].main,
      humidity: now.main.humidity,
      windSpeed: now.wind?.speed,
      visibility:
        typeof now.visibility === "number" ? Math.round(now.visibility / 1000) : undefined,
      sunrise: sun(now.sys?.sunrise),
      sunset: sun(now.sys?.sunset),
    },
    forecast: [...days].map(([date, { temps, skies }]) => ({
      date,
      high: Math.round(Math.max(...temps)),
      low: Math.round(Math.min(...temps)),
      condition: usual(skies),
    })),
  };
}

async function openWeather({ lat, lon }: Spot): Promise<Weather> {
  const rest = `lat=${lat}&lon=${lon}&units=metric&appid=${config.OPENWEATHER_API_KEY}`;
  const [now, next] = await Promise.all([
    ask(`https://api.openweathermap.org/data/2.5/weather?${rest}`),
    ask(`https://api.openweathermap.org/data/2.5/forecast?${rest}`),
  ]);
  return readOpenWeather(now, next);
}

// ponytail: per process, so a restart forgets it; each device keeps its own copy too
// (client/src/lib/weather.ts). Cleared when it passes 1,000 places.
const read = new Map<string, Weather>();
export const forgetWeather = () => read.clear();

export type WeatherAnswer =
  | { weather: Weather; at: Spot }
  /** `at` is null when the place itself couldn't be found. */
  | { weather: null; at: Spot | null };

/** `where` is "lat,lon" or a place name. */
export async function findWeather(where: string): Promise<WeatherAnswer> {
  const pair = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(where);
  const at: Spot | null = pair
    ? { lat: Number(pair[1]), lon: Number(pair[2]) }
    : await geocode(where);
  if (!at || Math.abs(at.lat) > 90 || Math.abs(at.lon) > 180) return { weather: null, at: null };

  const spot = { lat: at.lat, lon: at.lon };
  const key = `${spot.lat.toFixed(2)},${spot.lon.toFixed(2)}`;
  const last = read.get(key);
  if (last && Date.now() - Date.parse(last.asOf) < FRESH_MS) return { weather: last, at: spot };

  const services: [string, () => Promise<Weather>][] = [
    ["Open-Meteo", async () => readOpenMeteo(await ask(openMeteoUrl(spot)))],
  ];
  if (config.OPENWEATHER_API_KEY) services.unshift(["OpenWeather", () => openWeather(spot)]);
  for (const [name, answer] of services) {
    try {
      const weather = await answer();
      if (read.size > 1000) read.clear();
      read.set(key, weather);
      return { weather, at: spot };
    } catch (err: any) {
      // The reason is the whole diagnosis. No place, no key, no person.
      console.warn(`[weather] ${name} failed: ${err?.name} ${err?.message}`);
    }
  }
  return { weather: last ? keptWeather(last) : null, at: spot };
}
