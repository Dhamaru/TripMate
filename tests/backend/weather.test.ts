/** @vitest-environment node */
/** Weather for a place near Vijayawada, which answered 503 on the live site. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../server/config";
import { findWeather, forgetWeather } from "../../server/services/weather";
import { weatherHandler } from "../../server/agent/tools/handlers/weatherHandler";

const WHERE = "16.53,80.63";
const at = { lat: 16.53, lon: 80.63 };
const DAY = 86_400_000;
const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

const openMeteo = () => ({
  current: {
    temperature_2m: 27.4,
    relative_humidity_2m: 61,
    weather_code: 2,
    wind_speed_10m: 2.44,
  },
  daily: {
    time: [0, 1, 2].map(day),
    temperature_2m_max: [30.2, 31, null],
    temperature_2m_min: [19.6, 20, 21],
    weather_code: [2, 61, 0],
    uv_index_max: [6.2, 6, 6],
    sunrise: [`${day(0)}T06:36`],
    sunset: [`${day(0)}T17:43`],
  },
});
// 27 December 2026, 18:00 in India.
const dt = Date.UTC(2026, 11, 27, 12, 30) / 1000;
const now = {
  dt,
  timezone: 19800,
  main: { temp: 26.6, humidity: 58 },
  wind: { speed: 3.1 },
  visibility: 10000,
  weather: [{ main: "Clouds" }],
  sys: {
    sunrise: Date.UTC(2026, 11, 27, 1, 6) / 1000,
    sunset: Date.UTC(2026, 11, 27, 12, 13) / 1000,
  },
};
const slot = (hours: number, max: number, min: number, main: string) => ({
  dt: dt + hours * 3600,
  main: { temp_max: max, temp_min: min },
  weather: [{ main }],
});
const next = {
  // 21:00 the same day, then 00:00, 03:00 and 06:00 of the 28th in India.
  list: [
    slot(3, 24, 22, "Clear"),
    slot(6, 21, 20, "Rain"),
    slot(9, 20, 19, "Rain"),
    slot(12, 29, 18, "Clear"),
  ],
};

function services(answers: { openWeather?: unknown; openMeteo?: unknown }) {
  const mock = vi.fn(async (input: unknown) => {
    const url = String(input);
    const body = url.includes("openweathermap.org/data/2.5/weather")
      ? answers.openWeather
      : url.includes("openweathermap.org/data/2.5/forecast")
        ? answers.openWeather && next
        : url.includes("api.open-meteo.com")
          ? answers.openMeteo
          : undefined;
    if (!body) return { ok: false, status: 429, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => body };
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

beforeEach(() => {
  forgetWeather();
  (config as any).OPENWEATHER_API_KEY = "test-key";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  (config as any).OPENWEATHER_API_KEY = "";
});

it("reads the main service, by the place's own days", async () => {
  services({ openWeather: now });
  const { weather } = await findWeather(WHERE);
  expect(weather).toMatchObject({
    source: "openweather",
    current: {
      temperature: 27,
      condition: "Clouds",
      visibility: 10,
      sunrise: "6:36 AM",
      sunset: "5:43 PM",
    },
    forecast: [
      { date: "2026-12-27", high: 27, low: 22 },
      { date: "2026-12-28", high: 29, low: 18, condition: "Rain" },
    ],
  });
  expect(weather!.kept).toBeUndefined();
});

it("uses the backup when the main one refuses, or has no key", async () => {
  for (const key of ["test-key", ""]) {
    forgetWeather();
    (config as any).OPENWEATHER_API_KEY = key;
    services({ openMeteo: openMeteo() });
    const { weather } = await findWeather(WHERE);
    expect(weather).toMatchObject({
      source: "fallback-route",
      current: { temperature: 27, condition: "Partly cloudy", humidity: 61, windSpeed: 2.4 },
    });
    // A day with a gap in it is left out, not shown as 0 degrees.
    expect(weather!.forecast.map((d) => d.high)).toEqual([30, 31]);
  }
});

it("keeps the last good forecast, with its time, when both stop answering", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  services({ openMeteo: openMeteo() });
  const first = (await findWeather(WHERE)).weather!;
  services({});
  vi.setSystemTime(Date.now() + DAY);
  const { weather } = await findWeather(WHERE);
  expect(weather).toMatchObject({ kept: true, asOf: first.asOf, current: first.current });
  expect(weather!.forecast.map((d) => d.high)).toEqual([31]);
  // Back again: the new answer replaces it.
  services({ openMeteo: openMeteo() });
  expect((await findWeather(WHERE)).weather!.kept).toBeUndefined();
  services({});
  vi.setSystemTime(Date.now() + 5 * DAY);
  expect((await findWeather(WHERE)).weather).toBeNull();
});

it("says where it is when nobody answers, and never logs the key", async () => {
  services({});
  expect(await findWeather(WHERE)).toEqual({ weather: null, at });
  const logged = vi.mocked(console.warn).mock.calls.flat().join();
  expect(logged).toContain("OpenWeather failed: Error HTTP 429");
  expect(logged).toContain("Open-Meteo failed: Error HTTP 429");
  expect(logged).not.toMatch(/test-key|16\.53/);
});

it("asks once for the same place within ten minutes", async () => {
  const mock = services({ openMeteo: openMeteo() });
  await findWeather(WHERE);
  const calls = mock.mock.calls.length;
  await findWeather("16.5301,80.6302");
  expect(mock.mock.calls.length).toBe(calls);
});

it("gives Atlas the main service when Open-Meteo refuses", async () => {
  services({ openWeather: now });
  const res = await weatherHandler({ location: WHERE });
  expect(res).toMatchObject({ success: true, data: { source: "openweather" } });
});
