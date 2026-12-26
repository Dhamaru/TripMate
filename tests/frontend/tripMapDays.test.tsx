import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import L from "leaflet";
import { TripMap } from "@/components/TripMap";
import { stopsByDay } from "@/lib/mapStops";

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
    (m) => `${m.textContent} ${m.getAttribute("title")}`,
  );
const lines = (c: Element) => c.querySelectorAll(".leaflet-overlay-pane path").length;

describe("trip map, one day at a time", () => {
  it("numbers a day's stops in visit order and keeps each one's own index", () => {
    const [first, second] = stopsByDay(itinerary);
    expect(first.map((s) => [s.order, s.act.id, s.actIndex])).toEqual([
      [1, "Notre-Dame", 1],
      [2, "Louvre", 0],
    ]);
    expect(second[0]).toMatchObject({ order: 1, lat: null });
  });

  it("shows the chosen day with its line, and pins only for All", async () => {
    const { container } = render(<TripMap destination="Paris" itinerary={itinerary} />);
    await waitFor(() => expect(pins(container)).toEqual(["1 Notre-Dame", "2 Louvre"]));
    expect(lines(container)).toBe(2); // the line and its white edge

    fireEvent.click(screen.getByTestId("map-day-2"));
    expect(pins(container)).toEqual(["2 Eiffel Tower"]);
    expect(lines(container)).toBe(0);
    expect(screen.getByTestId("map-note")).toHaveTextContent("1 stop has no location");

    fireEvent.click(screen.getByTestId("map-day-3"));
    expect(pins(container)).toEqual([]);
    expect(screen.getByTestId("map-note")).toHaveTextContent("Nothing to show for day 3 yet.");

    fireEvent.click(screen.getByTestId("map-day-all"));
    expect(pins(container)).toEqual(["1 Notre-Dame", "1 Louvre", "2 Eiffel Tower"]);
    expect(lines(container)).toBe(0);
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
