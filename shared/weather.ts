// Weather in one shape, whoever measured it. The server asks first; when it can't,
// the person's own device asks Open-Meteo, so both read the answer the same way.

export interface Weather {
  source: "openweather" | "fallback-route";
  /** When this was read. A kept forecast shows it. */
  asOf: string;
  /** True when nobody answered just now and this is the last good one. */
  kept?: boolean;
  current: {
    temperature: number;
    condition: string;
    humidity?: number;
    /** Metres a second. */
    windSpeed?: number;
    uv_index?: number;
    /** Kilometres. */
    visibility?: number;
    sunrise?: string;
    sunset?: string;
  };
  forecast: { date: string; high: number; low: number; condition: string }[];
}

export interface Spot {
  lat: number;
  lon: number;
}

/** "14:05" as "2:05 PM". */
export function clock12(hhmm: string): string {
  const [h, m] = hhmm.split(":");
  return `${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? "AM" : "PM"}`;
}

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
export const openMeteoUrl = ({ lat, lon }: Spot) =>
  `${OPEN_METEO}?latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=7&wind_speed_unit=ms` +
  "&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,visibility" +
  "&daily=weather_code,temperature_2m_max,temperature_2m_min,uv_index_max,sunrise,sunset";

function wmo(code: number): string {
  if (code === 0) return "Clear";
  if (code <= 2) return "Partly cloudy";
  if (code === 3) return "Cloudy";
  if (code <= 48) return "Fog";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Rain showers";
  if (code <= 86) return "Snow showers";
  return "Thunderstorm";
}

const maybe = (v: unknown, to = (n: number) => Math.round(n)) =>
  typeof v === "number" && Number.isFinite(v) ? to(v) : undefined;
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** Throws when the answer has no weather in it: a gap must never read as 0 degrees. */
export function readOpenMeteo(body: any): Weather {
  const now = body?.current;
  const daily = body?.daily;
  if (typeof now?.temperature_2m !== "number" || typeof now.weather_code !== "number") {
    throw new Error("no reading in the answer");
  }
  const sun = (iso: unknown) =>
    typeof iso === "string" && iso.includes("T") ? clock12(iso.split("T")[1]) : undefined;
  return {
    source: "fallback-route",
    asOf: new Date().toISOString(),
    current: {
      temperature: Math.round(now.temperature_2m),
      condition: wmo(now.weather_code),
      humidity: maybe(now.relative_humidity_2m),
      windSpeed: maybe(now.wind_speed_10m, oneDecimal),
      visibility: maybe(now.visibility, (m) => Math.round(m / 1000)),
      uv_index: maybe(daily?.uv_index_max?.[0]),
      sunrise: sun(daily?.sunrise?.[0]),
      sunset: sun(daily?.sunset?.[0]),
    },
    forecast: ((daily?.time ?? []) as string[]).flatMap((date, i) => {
      const high = daily.temperature_2m_max?.[i];
      const low = daily.temperature_2m_min?.[i];
      const code = daily.weather_code?.[i];
      return [high, low, code].every((n) => typeof n === "number")
        ? [{ date, high: Math.round(high), low: Math.round(low), condition: wmo(code) }]
        : [];
    }),
  };
}

/** The last good forecast, marked as kept and without the days that have gone. */
export function keptWeather(last: Weather, now = new Date()): Weather | null {
  // Four days on, nearly every day it covered is over.
  if (+now - Date.parse(last.asOf) > 4 * 86_400_000) return null;
  const today = now.toISOString().slice(0, 10);
  return { ...last, kept: true, forecast: last.forecast.filter((d) => d.date >= today) };
}
