import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BeforeYouGo, tripForecast, areasByDay } from "@/components/trip/BeforeYouGo";
import { guessHomeCurrency } from "@/lib/homeCurrency";
import { useCityWeather } from "@/hooks/useCityWeather";

vi.mock("@/lib/homeCurrency", () => ({ guessHomeCurrency: vi.fn(() => "INR") }));

const asked: string[] = [];
let country: any;

beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      asked.push(String(url));
      const body = String(url).includes("/geocode") ? [{ address: country }] : { rate: 2.61 };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const stop = (location: string) => ({ id: location + Math.random(), title: "x", location });
const show = (destination: string, weather?: any, onShowHotels = vi.fn()) => {
  const trip: any = {
    destination,
    itinerary: [{ activities: [stop("Panaji"), stop("Panaji"), stop("Agonda")] }],
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BeforeYouGo trip={trip} weather={weather} onShowHotels={onShowHotels} />
    </QueryClientProvider>,
  );
  return onShowHotels;
};
const open = () => fireEvent.click(screen.getByTestId("before-you-go"));

describe("a trip through two countries", () => {
  const trip: any = {
    destination: "Delhi",
    days: 3,
    startDate: "2027-03-10",
    places: [
      { id: "d", name: "Delhi", days: 1 },
      { id: "b", name: "Bangkok", days: 2 },
    ],
    itinerary: [],
  };
  const forecast = (low: number) => ({
    source: "openweather",
    current: { temperature: low, condition: "Clear" },
    forecast: ["2027-03-10", "2027-03-11", "2027-03-12"].map((date) => ({
      date,
      low,
      high: low + 5,
      condition: "Clear",
    })),
  });

  it("reads each day's forecast from its own city", () => {
    const days = tripForecast(trip, null, (c) => (c === "Delhi" ? forecast(10) : forecast(30)));
    expect(days.map((d: any) => [d.city, d.low])).toEqual([
      ["Delhi", 10],
      ["Bangkok", 30],
      ["Bangkok", 30],
    ]);
    // One city without an answer leaves only its own days out.
    expect(tripForecast(trip, null, (c) => (c === "Delhi" ? forecast(10) : null))).toHaveLength(1);
  });

  it("gives each country's money and numbers, and says which city it couldn't place", async () => {
    let lost = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = String(url);
        const code = u.includes("Delhi") ? "in" : "th";
        const body = u.includes("/geocode")
          ? lost && code === "th"
            ? []
            : [{ address: { country_code: code } }]
          : u.includes("/weather")
            ? forecast(20)
            : { rate: 2.61 };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    const view = () =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <BeforeYouGo trip={trip} onShowHotels={vi.fn()} />
        </QueryClientProvider>,
      );
    const first = view();
    open();
    await waitFor(() => expect(screen.getAllByTestId("ready-emergency")).toHaveLength(2));
    const [here, there] = screen.getAllByTestId("ready-emergency");
    expect(here).toHaveTextContent("112");
    expect(there).toHaveTextContent("Police191");
    expect(screen.getAllByRole("heading", { name: "Thailand" })).toHaveLength(2);
    first.unmount();

    lost = true;
    view();
    open();
    expect(await screen.findByTestId("ready-lookup-failed")).toHaveTextContent(
      "which country Bangkok is in",
    );
    expect(screen.getAllByTestId("ready-emergency")).toHaveLength(1);
  });
});

it("has the forecast for a city they return to, written another way", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ source: "openweather", current: { temperature: 20 } })),
  );
  const trip = {
    destination: "Paris, France",
    days: 3,
    places: [
      { id: "a", name: "Paris, France", days: 1 },
      { id: "b", name: "Oslo", days: 1 },
      { id: "c", name: "Paris", days: 1 },
    ],
  };
  const { result } = renderHook(() => useCityWeather(trip, true), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.weatherOf("Paris")).toBeTruthy());
  expect(result.current.weatherOf("Paris")).toBe(result.current.weatherOf("Paris, France"));
});

describe("Before you go", () => {
  it("asks for nothing until it's opened, and never calls the translator or the billed lookups", async () => {
    country = { country: "Thailand", country_code: "th" };
    show("Bangkok");
    expect(asked).toEqual([]);
    open();
    await waitFor(() =>
      expect(screen.getByTestId("ready-money")).toHaveTextContent("฿1 is ₹2.61."),
    );
    expect(screen.getByTestId("ready-emergency")).toHaveTextContent("Police191");
    expect(screen.getByRole("link", { name: /Wikipedia/ })).toBeInTheDocument();
    expect(asked.some((u) => /translate|emergency|places/.test(u))).toBe(false);
  });

  it("says nothing to exchange at home", async () => {
    country = { country: "India", country_code: "in" };
    show("Goa");
    open();
    await waitFor(() =>
      expect(screen.getByTestId("ready-money")).toHaveTextContent("Nothing to exchange"),
    );
    expect(screen.getByRole("link", { name: /Government of India/ })).toHaveAttribute(
      "href",
      "https://112.gov.in/about",
    );
    expect(guessHomeCurrency).toHaveBeenCalled();
    expect(asked.some((u) => u.includes("/currency"))).toBe(false);
  });

  it("admits what it doesn't know instead of guessing", async () => {
    country = { country: "Bhutan", country_code: "bt" };
    show("Thimphu", {
      source: "fallback",
      current: { temperature: 25, condition: "Clouds" },
    });
    open();
    await waitFor(() =>
      expect(screen.getByTestId("ready-emergency")).toHaveTextContent(
        "We don't have numbers for Bhutan",
      ),
    );
    expect(screen.getByTestId("ready-emergency")).not.toHaveTextContent("112");
    expect(screen.getByTestId("ready-money")).toHaveTextContent("don't have an exchange rate");
    expect(screen.getByTestId("ready-weather")).toHaveTextContent("No live reading");
    expect(screen.getByTestId("ready-weather")).not.toHaveTextContent("25");
  });

  it("says the lookup failed, and tries again when asked", async () => {
    country = undefined;
    show("Goa", { source: "fallback-route", current: { temperature: 24.4, condition: "Clouds" } });
    open();
    expect(await screen.findByTestId("ready-lookup-failed")).toBeInTheDocument();
    expect(screen.getByTestId("ready-money")).not.toHaveTextContent("don't have");
    expect(screen.getByTestId("ready-weather")).toHaveTextContent("24°C, clouds there today");

    country = { country_code: "in" };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.getByTestId("ready-emergency")).toHaveTextContent("Emergency112"),
    );
    expect(screen.queryByTestId("ready-lookup-failed")).toBeNull();
  });

  it("shows the forecast only for trip days it reaches, and says when today's weather isn't one", () => {
    const weather = {
      source: "openweather",
      current: { temperature: 29, condition: "Clear" },
      forecast: [
        { date: "2027-01-10", low: 20, high: 30, condition: "Clear" },
        { date: "2027-01-11", low: 21, high: 31, condition: "Rain" },
        { day: "Tue", low: 1, high: 2, condition: "Snow" }, // an undated guess
      ],
    };
    const on = (startDate: string | undefined, days: number, source = "openweather") =>
      tripForecast({ startDate, days } as any, { ...weather, source }).map((d) => d.date);
    expect(on("2027-01-11T00:00:00.000Z", 3)).toEqual(["2027-01-11"]);
    expect(on("2027-01-09T00:00:00.000Z", 2)).toEqual(["2027-01-10"]);
    expect(on("2027-02-01T00:00:00.000Z", 3)).toEqual([]);
    expect(on(undefined, 3)).toEqual([]);
    expect(on("2027-01-11T00:00:00.000Z", 3, "ai")).toEqual([]); // a model's guess
    show("Goa", weather);
    open();
    expect(screen.getByTestId("ready-weather")).toHaveTextContent(
      "That's today's weather, not a forecast for your trip.",
    );
  });

  it("lists the areas by day, and opens the hotel search", () => {
    const onShowHotels = show("Goa", {
      source: "openweather",
      current: { temperature: 29.6, condition: "Clear" },
    });
    open();
    expect(screen.getByTestId("ready-weather")).toHaveTextContent("30°C, clear there today");
    expect(screen.getByTestId("ready-areas")).toHaveTextContent("Day 1Panaji, Agonda");
    fireEvent.click(screen.getByTestId("ready-hotels"));
    expect(onShowHotels).toHaveBeenCalled();
  });

  it("says when days are far apart, and only when it can measure it", () => {
    const at = (title: string, location: string, lat?: number, lon?: number) => ({
      ...{ title, location, lat, lon },
    });
    const days = areasByDay({
      itinerary: [
        {
          activities: [
            at("Fort", "Sinquerim", 15.49, 73.77),
            at("Lunch", "Candolim", 15.52, 73.76),
          ],
        },
        { activities: [at("Church", "Old Goa", 15.5, 73.91)] },
        { activities: [at("Somewhere", "Somewhere")] },
        { activities: [] },
        { activities: [at("Kayak", "Palolem", 15.01, 74.02)] },
      ],
    } as any);
    expect(days.map((d) => d.day)).toEqual([1, 2, 3, 5]);
    expect(days[0].areas).toEqual(["Sinquerim", "Candolim"]);
    expect(days[1].far).toBeNull(); // 16 km
    expect(days[2]).toMatchObject({ areas: [], mapped: false, far: null });
    expect(days[3].far).toEqual({ km: 55, from: 2 });
  });
});
