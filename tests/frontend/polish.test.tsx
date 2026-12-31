import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { shortPlace } from "@/components/EmergencyServices";
import { ImportPlanPreview } from "@/components/ImportPlanPreview";
import { toPlaces } from "@/components/trip/PlacesEditor";
import { importedTrip, withCities } from "@/lib/importedTrip";
import { Still } from "@/components/page/PageParts";
import { roadsFor } from "@/lib/darkRoads";
import { queryClient } from "@/lib/queryClient";
import HelpCenter from "@/pages/support/HelpCenter";
import NotFound from "@/pages/not-found";
import { useAuthStore } from "@/store";
import { placesFromDays } from "@shared/places";
import { tripStyleName } from "@shared/tripStyles";

vi.mock("@/components/layout/Layout", () => ({
  default: ({ children }: any) => <div data-testid="app-menu">{children}</div>,
}));

const page = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => queryClient.clear());
afterEach(() => {
  vi.useRealTimers();
  useAuthStore.setState({ isAuthenticated: false, user: null } as any);
});

it("a wait over ten seconds says so, and Retry asks again even when the first try hangs", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let tries = 0;
  function List() {
    const { data } = useQuery({
      queryKey: ["hangs"],
      queryFn: () => (++tries === 1 ? new Promise<string>(() => {}) : "Here it is"),
    });
    return data ? <p>{data}</p> : <Still small label="Getting it" />;
  }
  page(<List />);
  act(() => void vi.advanceTimersByTime(9_000));
  expect(screen.queryByTestId("still-late")).toBeNull();
  act(() => void vi.advanceTimersByTime(1_500));
  expect(screen.getByTestId("still-late")).toHaveTextContent("taking longer than usual");
  fireEvent.click(screen.getByTestId("button-still-retry"));
  await waitFor(() => expect(screen.getByText("Here it is")).toBeInTheDocument());
});

it("keeps the menu for people who are signed in, and only for them", async () => {
  const { unmount } = page(<HelpCenter />);
  expect(screen.queryByTestId("app-menu")).toBeNull();
  unmount();
  useAuthStore.setState({ isAuthenticated: true, user: { id: "a", isRoomGuest: true } } as any);
  const guest = page(<HelpCenter />);
  expect(screen.queryByTestId("app-menu")).toBeNull();
  guest.unmount();
  useAuthStore.setState({ isAuthenticated: true, user: { id: "a" } } as any);
  const help = page(<HelpCenter />);
  expect(await screen.findByTestId("app-menu")).toHaveTextContent("Help");
  help.unmount();
  page(<NotFound />);
  expect(await screen.findByTestId("app-menu")).toHaveTextContent("Wrong turn");
});

it("Help tells the truth about downloading maps", () => {
  page(<HelpCenter />);
  expect(document.body).not.toHaveTextContent(/paused/i);
  expect(document.body).toHaveTextContent("tap Download this area");
});

it("heads Emergency with the short name of the place", () => {
  const full = "Moghalrajpuram, Vijayawada, Vijayawada Urban, NTR, Andhra Pradesh, 520010, India";
  expect(shortPlace(full)).toBe("Moghalrajpuram");
  expect(shortPlace("12-3, 520010, Governorpet, India")).toBe("Governorpet");
  expect(shortPlace("東京都, 日本")).toBe("東京都");
  expect(shortPlace("Goa")).toBe("Goa");
});

it("has one name for each trip style, whatever was saved", () => {
  expect(tripStyleName({ travelStyle: "culinary" })).toBe("Food");
  expect(tripStyleName({ travelStyles: ["Relaxed", "culinary"] })).toBe("Relaxed and Food");
  for (const travelStyle of ["standard", "mid", "", undefined])
    expect(tripStyleName({ travelStyle })).toBe("Mixed");
  const plan = { destination: "Goa", days: 2, tripStyle: "mid", budgetBracket: "mid" };
  render(<ImportPlanPreview {...({ plan, money: String } as any)} />);
  expect(screen.getByText("Goa, 2 days, Mixed trip")).toBeInTheDocument();
});

describe("a pasted plan through several cities", () => {
  const read = (...cities: string[]) =>
    withCities({
      destination: cities[0],
      days: cities.length,
      itinerary: cities.map((location, i) => ({
        location,
        activities: [{ title: `Stop ${i + 1}` }],
      })),
    });
  const form = { scheduleText: "", startDate: "", groupSize: "2", budget: "", currency: "INR" };
  let plan: any;
  function Preview({ start }: { start: any }) {
    const [p, set] = useState(start);
    plan = p;
    return <ImportPlanPreview {...({ plan: p, money: String, onChange: set } as any)} />;
  }
  const show = (...cities: string[]) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Preview start={read(...cities)} />
      </QueryClientProvider>,
    );
  const headings = () => [...document.querySelectorAll(".plan-date")].map((h) => h.textContent);

  it("shows the cities, and the city of each day", () => {
    show("Jaipur", "Jaipur", "Agra");
    expect(screen.getByText("Jaipur, Agra, 3 days, Mixed trip")).toBeInTheDocument();
    expect(headings()).toEqual(["Jaipur", "Jaipur", "Jaipur to Agra"]);
    // Days are fixed here, so there's nothing to reorder.
    expect(screen.queryByTestId("button-city-up-1")).toBeNull();
  });

  it("gives a removed city's days to the one before, and loses no stop", () => {
    show("North Goa", "South Goa", "South Goa");
    fireEvent.click(screen.getByTestId("button-city-remove-1"));
    expect(plan.cities.map((c: any) => [c.name, c.days])).toEqual([["North Goa", "3"]]);
    expect(headings()).toEqual(["North Goa", "North Goa", "North Goa"]);
    expect(screen.queryByTestId("cities-problem")).toBeNull();
    const trip = importedTrip(plan, form, []);
    expect(trip).toMatchObject({ destination: "North Goa", days: 3, places: undefined });
    expect(trip.itinerary.map((d: any) => d.activities[0].title)).toEqual([
      "Stop 1",
      "Stop 2",
      "Stop 3",
    ]);
  });

  it("knows one city by two spellings, and cuts a name too long to save", () => {
    const long = "x".repeat(250);
    const { places } = placesFromDays(
      ["São Paulo", "Sao Paulo", long, long, "पुणे", "पणे", 7, null].map((location) => ({
        location,
      })),
    );
    expect(places.map((p) => [p.name.length, p.days])).toEqual([
      [9, 2],
      [200, 2],
      [4, 1],
      [3, 3],
    ]);
  });

  it("won't save while the cities don't add up to the plan's days", () => {
    show("Jaipur", "Agra");
    fireEvent.change(screen.getByTestId("input-city-days-1"), { target: { value: "2" } });
    expect(screen.getByTestId("cities-problem")).toHaveTextContent(
      "The plan has 2 days, and the cities add up to 3.",
    );
    expect(screen.getByTestId("button-save-import")).toBeDisabled();
  });

  it("puts what's past five cities under the fifth, and says so", () => {
    show("A", "B", "C", "D", "E", "F", "G", "F");
    expect(screen.getByTestId("import-others")).toHaveTextContent(
      "the days in F, G are under E. No day or stop is left out.",
    );
    const places = toPlaces(plan.cities).map((p) => [p.name, p.days]);
    // Changed since: who's under whom isn't known any more.
    fireEvent.click(screen.getByTestId("button-city-remove-4"));
    expect(screen.queryByTestId("import-others")).toBeNull();
    expect(places).toEqual([
      ["A", 1],
      ["B", 1],
      ["C", 1],
      ["D", 1],
      ["E", 4],
    ]);
  });
});

it("draws roads dark under the dark filter, and puts their colours back", () => {
  const colours: Record<string, unknown> = {};
  const line = (id: string, from: string, color: string) => ({
    id,
    type: "line",
    "source-layer": from,
    paint: { "line-color": color },
  });
  const layers = [
    line("road_minor", "transportation", "#fff"),
    line("road_major_rail", "transportation", "#bbb"),
    line("waterway", "waterway", "#00f"),
  ];
  const view: any = {
    getStyle: () => ({ layers }),
    setPaintProperty: (id: string, _: string, c: unknown) => (colours[id] = c),
  };
  roadsFor(view, true);
  expect(Object.keys(colours)).toEqual(["road_minor"]);
  expect(colours.road_minor).not.toBe("#fff");
  roadsFor(view, false);
  expect(colours.road_minor).toBe("#fff");
});
