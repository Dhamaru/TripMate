import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import L from "leaflet";
import { TripMap } from "@/components/TripMap";
import {
  groupPins,
  isPlaced,
  mapDays,
  openingDay,
  PIN_HEIGHT,
  worldPx,
  zoomAlone,
} from "@/lib/mapStops";

// jsdom can draw SVG but fails the check Leaflet does for it.
(L.Browser as { svg: boolean }).svg = true;
vi.mock("leaflet.heat", () => ({}));
vi.mock("@/components/layout/ThemeProvider", () => ({ useTheme: () => ({ theme: "light" }) }));

const at = (id: string, time: string, lat?: number, lon?: number) => ({
  id,
  title: id,
  time,
  lat,
  lon,
});
const itinerary = [
  {
    activities: [at("Louvre", "15:00", 48.8606, 2.3376), at("Notre-Dame", "09:30", 48.853, 2.3499)],
  },
  { activities: [at("Market", "13:00"), at("Eiffel Tower", "17:00", 48.8584, 2.2945)] },
  { activities: [] },
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        String(url).includes("geocode")
          ? [{ lat: "48.85", lon: "2.35", display_name: "Paris", class: "place" }]
          : { reports: [] },
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pins = (c: Element) =>
  [...c.querySelectorAll(".leaflet-marker-icon")].map(
    (m) => `${m.textContent} ${m.getAttribute("title")?.split(". Day")[0]}`,
  );
const lines = (c: Element) => c.querySelectorAll(".leaflet-overlay-pane path").length;
const lit = () =>
  [...document.querySelectorAll(".map-list [aria-current]")].map(
    (b) => b.querySelector("strong")!.textContent,
  );

describe("days on a map", () => {
  it("numbers a day's stops in visit order and keeps each one's own index", () => {
    const [first, second] = mapDays(itinerary);
    expect(first.stops.map((s) => [s.order, s.id, s.actIndex])).toEqual([
      [1, "Notre-Dame", 1],
      [2, "Louvre", 0],
    ]);
    expect(second.stops[0]).toMatchObject({ order: 1, lat: null });
  });

  it("opens on today during the trip, otherwise on day 1", () => {
    const days = mapDays(itinerary, "2026-12-26T00:00:00.000Z");
    expect(days.map((d) => d.date)).toEqual(["2026-12-26", "2026-12-27", "2026-12-28"]);
    expect(openingDay(days, new Date(2026, 11, 27, 0, 5))).toBe(1);
    expect(openingDay(days, new Date(2026, 11, 28, 23, 55))).toBe(2);
    expect(openingDay(days, new Date(2027, 0, 5))).toBe(0);
    expect(openingDay(mapDays(itinerary), new Date())).toBe(0);
  });

  it("never lets one pin cover another, at any zoom, and never loses a stop", () => {
    // 40 stops across a city, some on the very same spot.
    const many = [0, 1, 2, 3].map((d) => ({
      activities: Array.from({ length: 10 }, (_, i) =>
        at(
          `${d}-${i}`,
          "",
          48.85 + ((i * 7 + d) % 9) * 0.004,
          2.3 + ((i * 5 + d * 3) % 11) * 0.006,
        ),
      ),
    }));
    const stops = mapDays(many)
      .flatMap((d) => d.stops)
      .filter(isPlaced);
    for (const everyDay of [true, false])
      for (let zoom = 3; zoom <= 17; zoom++) {
        const drawn = groupPins(stops, { zoom, tile: 256, everyDay });
        expect(drawn.flatMap((p) => p.stops)).toHaveLength(40);
        const boxes = drawn.map((p) => ({ ...worldPx(p.lat, p.lon, zoom, 256), w: p.width }));
        boxes.forEach((a, i) =>
          boxes.slice(i + 1).forEach((b) => {
            const over = a.x < b.x + b.w && b.x < a.x + a.w && Math.abs(a.y - b.y) < PIN_HEIGHT;
            expect(over).toBe(false);
          }),
        );
      }
  });

  it("says which stops a shared pin holds, and where they come apart", () => {
    const close = mapDays([
      { activities: [at("a", "09:00", 48.86, 2.33), at("b", "10:00", 48.8605, 2.3305)] },
      { activities: [at("c", "09:00", 48.862, 2.332), at("d", "10:00", 48.86, 2.33)] },
    ]);
    const all = close.flatMap((d) => d.stops).filter(isPlaced);
    const far = { zoom: 10, tile: 256 };
    expect(groupPins(all, { ...far, everyDay: true }).map((p) => [p.label, p.ink])).toEqual([
      ["D1, D2", undefined],
    ]);
    const [day1] = close.map((d) => d.stops.filter(isPlaced));
    expect(groupPins(day1, { ...far, everyDay: false })[0].label).toBe("1, 2");
    expect(zoomAlone(day1[1], day1, { ...far, max: 17, everyDay: false })).toBeGreaterThan(14);
    // Two stops on one spot share a pin, but nothing else is in it.
    const near = zoomAlone(all[0], all, { ...far, max: 17, everyDay: true });
    const shared = groupPins(all, { zoom: near, tile: 256, everyDay: true });
    expect(shared.find((p) => p.stops.includes(all[0]))!.stops.map((s) => s.id)).toEqual([
      "a",
      "d",
    ]);
    const week = mapDays([
      { activities: [1, 2, 3, 5].map((n) => at(`${n}`, `0${n}:00`, 48.86, 2.33)) },
    ]);
    const seen = week[0].stops.filter(isPlaced);
    expect(groupPins(seen, { ...far, everyDay: false })[0].label).toBe("1–4");
  });
});

describe("days without pins, on a trip through several cities", () => {
  const WHERE: Record<string, [number, number]> = { Tokyo: [35.7, 139.7], Rome: [41.9, 12.5] };
  const near = (at: [number, number]) =>
    expect.objectContaining([expect.closeTo(at[0], 1), expect.closeTo(at[1], 1)]);
  const open = () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const q = decodeURIComponent(String(url).split("q=")[1] ?? "");
        const [lat, lon] = WHERE[q] ?? [48.85, 2.35];
        return Response.json(
          String(url).includes("geocode") ? [{ lat, lon, display_name: q }] : { reports: [] },
        );
      }),
    );
    const cityOf = (i: number) => ["Paris", "Tokyo", "Rome"][i];
    const map = (days: any[]) => <TripMap destination="Paris" cityOf={cityOf} itinerary={days} />;
    const first = itinerary[0];
    const shown = render(map([first, { activities: [] }, { activities: [] }]));
    return { again: (days: any[]) => shown.rerender(map([first, ...days])) };
  };
  const day = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("open on their own city, each time", async () => {
    const view = vi.spyOn(L.Map.prototype, "setView");
    open();
    const last = () => view.mock.calls.at(-1)?.[0];
    await waitFor(() => expect(view).toHaveBeenCalled());
    for (const [n, city] of [
      ["Day 2", "Tokyo"],
      ["Day 3", "Rome"],
      ["Day 2", "Tokyo"],
      ["Day 3", "Rome"],
    ]) {
      day(n);
      await waitFor(() => expect(last()).toEqual(near(WHERE[city])));
      await new Promise((done) => setTimeout(done, 20));
      expect(last()).toEqual(near(WHERE[city]));
    }
    view.mockRestore();
  });

  it("show a stop once it's added", async () => {
    const view = vi.spyOn(L.Map.prototype, "setView");
    const fit = vi.spyOn(L.Map.prototype, "fitBounds");
    const { again } = open();
    await waitFor(() => expect(view).toHaveBeenCalled());
    day("Day 3");
    await waitFor(() => expect(view.mock.calls.at(-1)?.[0]).toEqual(near(WHERE.Rome)));
    fit.mockClear();
    again([{ activities: [] }, { activities: [at("Forum", "10:00", 41.89, 12.48)] }]);
    await waitFor(() => expect(fit).toHaveBeenCalled());
    view.mockRestore();
    fit.mockRestore();
  });
});

describe("trip map, one day at a time", () => {
  it("shows a day with its line and list, or every day by D number and legend", async () => {
    const { container } = render(
      <TripMap destination="Paris" itinerary={itinerary} startDate="2020-01-05" />,
    );
    await waitFor(() => expect(pins(container)).toEqual(["1 Notre-Dame", "2 Louvre"]));
    expect(lines(container)).toBe(2); // the line and its white edge
    expect(screen.getByTestId("map-day-2")).toHaveTextContent("Day 26 Jan");
    expect(screen.queryByTestId("map-legend")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("map-day-2"));
    expect(pins(container)).toEqual(["2 Eiffel Tower"]);
    expect(lines(container)).toBe(0);
    expect(screen.getByTestId("map-note")).toHaveTextContent("1 stop has no location");
    expect(screen.getByRole("button", { name: /Market.*stop 1.*No location/ })).toBeDisabled();

    fireEvent.click(screen.getByTestId("map-day-3"));
    expect(pins(container)).toEqual([]);
    expect(screen.getByTestId("map-note")).toHaveTextContent("Nothing to show for day 3 yet.");

    fireEvent.click(screen.getByTestId("map-day-all"));
    expect(pins(container).join()).toMatch(/D1.*D2 Eiffel Tower/);
    expect(lines(container)).toBe(0);
    expect(screen.getByTestId("map-legend")).toHaveTextContent("D1Day 1D2Day 2");
  });

  it("lights up a stop's pin and its line in the list together, from either", async () => {
    const { container } = render(<TripMap destination="Paris" itinerary={itinerary} />);
    await waitFor(() => expect(pins(container)).toHaveLength(2));
    fireEvent.click(container.querySelector('.leaflet-marker-icon[title^="Louvre"]')!);
    expect(lit()).toEqual(["Louvre"]);
    expect(container.querySelector(".is-picked")).toHaveTextContent("2");
    expect(container.querySelector(".leaflet-popup")).toHaveTextContent(
      /Louvre.*Day 1, stop 2, 15:00/,
    );

    fireEvent.click(screen.getByTestId("map-stop-0:Notre-Dame"));
    await waitFor(() => expect(lit()).toEqual(["Notre-Dame"]));
    expect(container.querySelectorAll(".is-picked")).toHaveLength(1);

    // Another day closes it.
    fireEvent.click(screen.getByTestId("map-day-2"));
    await waitFor(() => expect(lit()).toEqual([]));
  });

  it("switches to the stop's day when it's opened from the plan, then leaves you be", async () => {
    const { container } = render(
      <TripMap
        destination="Paris"
        itinerary={itinerary}
        focusTarget={{ lat: 48.8584, lon: 2.2945, label: "Eiffel Tower" }}
      />,
    );
    await waitFor(() => expect(pins(container)).toEqual(["2 Eiffel Tower"]));
    expect(screen.getByTestId("map-day-2")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("map-day-1"));
    expect(screen.getByTestId("map-day-1")).toHaveAttribute("aria-pressed", "true");
  });
});
