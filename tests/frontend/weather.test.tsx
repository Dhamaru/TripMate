import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { WeatherWidget } from "@/components/WeatherWidget";
import { queryClient } from "@/lib/queryClient";
import { fetchWeather } from "@/lib/weather";
import { server } from "../mocks/server";

const at = { lat: 16.53, lon: 80.63 };
const ours = (body: object, status = 200) =>
  server.use(http.get("*/api/v1/weather", () => HttpResponse.json(body, { status })));
const theirs = (ok: boolean) =>
  server.use(
    http.get("https://api.open-meteo.com/v1/forecast", () =>
      ok
        ? HttpResponse.json({ current: { temperature_2m: 26, weather_code: 0 } })
        : HttpResponse.json({}, { status: 429 }),
    ),
  );
const good = (temperature: number, asOf = new Date().toISOString()) => ({
  source: "openweather",
  asOf,
  current: { temperature, condition: "Clear" },
  forecast: [],
});

beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
});
afterEach(() => void vi.useRealTimers());

it("asks the forecast service itself when our server can't, by place or by name", async () => {
  ours({ error: "No weather service answered.", at }, 503);
  theirs(true);
  for (const where of [at, "Vijayawada"]) {
    localStorage.clear();
    const w = await fetchWeather(where);
    expect(w.current.temperature).toBe(26);
    expect(w.kept).toBeUndefined();
  }
});

it("shows the last good forecast with its time when nobody answers", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T09:00:00") });
  ours(good(24));
  await fetchWeather(at);
  vi.setSystemTime(new Date("2026-12-27T15:00:00"));
  ours({}, 503);
  theirs(false);
  render(
    <QueryClientProvider client={queryClient}>
      <WeatherWidget coords={at} />
    </QueryClientProvider>,
  );
  expect(await screen.findByTestId("weather-kept")).toHaveTextContent(
    /last forecast we got, from 9:00 am on 27 December/i,
  );
  expect(screen.getByTestId("weather-temperature")).toHaveTextContent("24°");
  expect(screen.queryByText("Right now")).toBeNull();
});

it("makes nothing up when there never was one", async () => {
  ours({}, 503);
  theirs(false);
  await expect(fetchWeather(at)).rejects.toThrow();
});
