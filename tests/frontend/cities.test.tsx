import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { citiesSeen } from "@shared/places";
import { CitiesDialog, movedText } from "@/components/trip/CitiesDialog";
import {
  PlacesEditor,
  newRow,
  placesProblem,
  toPlaces,
  type CityRow,
} from "@/components/trip/PlacesEditor";

const apiRequest = vi.fn();
vi.mock("@/lib/queryClient", async (real) => ({
  ...(await real<object>()),
  apiRequest: (...a: unknown[]) => apiRequest(...a),
  invalidateTrips: vi.fn(),
}));
vi.mock("@/hooks/usePlaceSuggestions", () => ({
  usePlaceSuggestions: () => ({ suggestions: [], isLoading: false }),
}));

const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const three = () => [
  newRow({ id: "j", name: "Jaipur", days: "2" }),
  newRow({ id: "a", name: "Agra", days: "1", fare: "900" }),
  newRow({ id: "d", name: "Delhi", days: "2", fare: "300" }),
];
let rows: CityRow[] = [];
function Editor({ start }: { start: CityRow[] }) {
  const [r, set] = useState(start);
  rows = r;
  return <PlacesEditor rows={r} onChange={set} currency="INR" people={2} />;
}
const names = () => rows.map((r) => r.name);

describe("the list of cities", () => {
  it("moves a city, drops the fares of changed journeys and keeps focus on it", async () => {
    wrap(<Editor start={three()} />);
    fireEvent.click(screen.getByRole("button", { name: "Move Delhi earlier" }));
    expect(names()).toEqual(["Jaipur", "Delhi", "Agra"]);
    expect(rows.map((r) => r.fare)).toEqual(["", "", ""]);
    expect(screen.getByRole("status")).toHaveTextContent("Delhi is now number 2 of 3.");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Move Delhi earlier" })).toHaveFocus(),
    );
  });

  it("removes a city, keeps the fare of an untouched journey and stops at five", () => {
    wrap(<Editor start={three()} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Jaipur" }));
    expect(names()).toEqual(["Agra", "Delhi"]);
    expect(rows.map((r) => r.fare)).toEqual(["", "300"]);
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId("button-add-city"));
    expect(rows).toHaveLength(5);
    expect(screen.queryByTestId("button-add-city")).toBeNull();
  });

  it("drops the fare of a renamed city on Enter, which saves without leaving the box", () => {
    wrap(<Editor start={three()} />);
    const box = screen.getByTestId("input-city-1");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "Goa" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(rows.map((r) => r.fare)).toEqual(["", "", ""]);
  });

  it("says what's wrong before anything is sent", () => {
    expect(placesProblem([newRow({ name: "Agra", days: "1" }), newRow({ days: "1" })])).toMatch(
      /Name every city/,
    );
    expect(placesProblem([newRow({ name: "Agra", days: "0" })])).toMatch(/at least one day/);
    expect(
      placesProblem([newRow({ name: "Agra", days: "1" }), newRow({ name: "agra", days: "1" })]),
    ).toMatch(/twice in a row/);
    expect(placesProblem(three().map((r) => ({ ...r, fare: "-5" })))).toMatch(/less than zero/);
    expect(placesProblem(three())).toBe("");
    // A blank fare is unknown, not free.
    expect(toPlaces(three().map((r) => ({ ...r, fare: "" })))[1]).not.toHaveProperty("fare");
  });
});

describe("saving the cities", () => {
  const lost = {
    id: "taj",
    title: "Taj Mahal",
    votes: 1,
    day: 3,
    city: "Agra",
    toDay: 2,
    toCity: "Jaipur",
  };
  const trip = { id: "t1", destination: "Jaipur", days: 5, currency: "INR", groupSize: 2 } as any;
  trip.places = toPlaces(three());
  const reply = (status: number, body: unknown) => ({
    ok: status < 400,
    status,
    json: async () => body,
  });
  beforeEach(() => apiRequest.mockReset());

  it("names the stops that lose their day and changes nothing until they choose", async () => {
    apiRequest.mockResolvedValueOnce(
      reply(409, { code: "STOPS_WITHOUT_A_DAY", stops: [lost], error: "x" }),
    );
    const close = vi.fn();
    wrap(<CitiesDialog trip={trip} open onOpenChange={close} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove Agra" }));
    fireEvent.click(screen.getByTestId("button-save-cities"));
    expect(await screen.findByTestId("lost-stops")).toHaveTextContent(
      "Day 3 in Agra, 1 vote. It would move to day 2 in Jaipur.",
    );
    expect(apiRequest.mock.calls[0][2]).not.toHaveProperty("stops");
    expect(close).not.toHaveBeenCalled();

    apiRequest.mockResolvedValueOnce(reply(200, { trip, moved: [lost] }));
    fireEvent.click(screen.getByTestId("button-move-stops"));
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(apiRequest.mock.calls[1][2]).toMatchObject({
      stops: "move",
      lost: ["taj"],
      base: citiesSeen(trip),
    });
  });

  it("keeps what they typed when the save fails", async () => {
    apiRequest.mockResolvedValueOnce(reply(409, { error: "Someone changed the cities." }));
    wrap(<CitiesDialog trip={trip} open onOpenChange={vi.fn()} />);
    fireEvent.change(await screen.findByTestId("input-city-days-0"), { target: { value: "4" } });
    fireEvent.click(screen.getByTestId("button-save-cities"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone changed the cities.");
    expect(screen.getByTestId("input-city-days-0")).toHaveValue(4);
  });

  it("says where moved stops went", () => {
    expect(movedText([lost, { ...lost, id: "b" }])).toBe(
      "2 stops from Agra are now on day 2 in Jaipur.",
    );
    expect(movedText([])).toBe("");
  });
});
