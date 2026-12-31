import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import { useAuthStore, useTripStore } from "@/store";

vi.mock("wouter", async (orig) => ({
  ...(await orig<object>()),
  useParams: () => ({ id: "t1" }),
}));
let lookUp: (kind: "hotels" | "food" | "sights", name: string) => void;
vi.mock("@/components/itinerary/ItineraryManager", () => ({
  ItineraryManager: (props: any) => ((lookUp = props.onViewInPlaces), null),
}));
import TripDetail from "@/pages/TripDetail";

let asked: string[];
let answer: (q: string) => Response;
const NAMES: Record<string, string[]> = {
  hotels: ["Inn 1", "Inn 2", "Inn 3", "Inn 4", "Inn 5", "The Mandovi"],
  restaurants: ["Cafe 1", "Cafe 2", "Cafe 3", "Cafe 4", "Cafe 5", "Ritz Classic"],
  sights: ["Fort 1", "Fort 2", "Fort 3", "Fort 4", "Fort 5", "Bom Jesus"],
};
const found = (names: string[]) =>
  HttpResponse.json({
    items: names.map((name) => ({ id: name, name, address: "", location: { lat: 15, lng: 73 } })),
  }) as never;

let resize: () => void;
let width: number;
const room = (px: number) => {
  width = px;
  resize?.();
};

beforeEach(() => {
  asked = [];
  answer = (q) =>
    found(
      NAMES[
        /hotels|Mandovi/.test(q) ? "hotels" : /restaurants|Ritz/.test(q) ? "restaurants" : "sights"
      ],
    );
  queryClient.clear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private read: () => void) {}
      observe(el: Element) {
        if (el.id === "suggested-places-section") resize = this.read;
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const real = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const box = real.call(this);
    return this.id === "suggested-places-section" ? { ...box, width } : box;
  });
  server.use(
    http.get("*/api/v1/places/search", ({ request }) => {
      const q = new URL(request.url).searchParams.get("query")!;
      asked.push(q);
      return answer(q);
    }),
    http.get("*/api/v1/*", () => HttpResponse.json([])),
  );
  const user = { id: "u1", firstName: "Asha" };
  useAuthStore.setState({ user, isAuthenticated: true, isLoading: false } as any);
  useTripStore.setState({
    currentTrip: {
      id: "t1",
      userId: "u1",
      destination: "Goa",
      days: 1,
      itinerary: [{ day: 1, dayIndex: 0, activities: [{ id: "a", title: "A" }] }],
    },
    fetchTrip: async () => {},
    isLoading: false,
    error: null,
  } as any);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, isAuthenticated: false } as any);
  useTripStore.setState({ currentTrip: null } as any);
});

const open = async (px: number, tab = "places") => {
  width = px;
  window.history.replaceState(null, "", `/?tab=${tab}`);
  render(
    <QueryClientProvider client={queryClient}>
      <TripDetail />
    </QueryClientProvider>,
  );
  if (tab === "places") await screen.findByTestId("button-toggle-hotels");
};
const tap = (key: string) => fireEvent.click(screen.getByTestId(`button-toggle-${key}`));
const lists = () =>
  screen.queryAllByTestId(/^places-(hotels|restaurants|spots)$/).map((e) => e.dataset.testid);

it("with room, shows a column for each list picked, and drops one tapped again", async () => {
  await open(1040);
  ["spots", "hotels", "restaurants"].forEach(tap);
  expect(lists()).toEqual(["places-hotels", "places-restaurants", "places-spots"]);
  await screen.findByText("Fort 1");
  tap("restaurants");
  expect(lists()).toEqual(["places-hotels", "places-spots"]);
});

it("without room, the buttons are tabs: one list, and only that one is searched for", async () => {
  await open(350);
  expect(asked).toEqual([]);
  tap("hotels");
  await screen.findByText("Inn 1");
  tap("restaurants");
  await screen.findByText("Cafe 1");
  expect(lists()).toEqual(["places-restaurants"]);
  tap("restaurants");
  expect(lists()).toEqual(["places-restaurants"]);
  tap("hotels");
  expect(screen.getByText("Inn 1")).toBeTruthy();
  expect(asked).toHaveLength(2);
  // Turned on its side, a tablet has room for both.
  act(() => room(1040));
  expect(lists()).toEqual(["places-hotels", "places-restaurants"]);
  expect(asked).toHaveLength(2);
});

it.each([
  ["hotels", "The Mandovi", "hotels"],
  ["food", "Ritz Classic", "restaurants"],
  ["sights", "Bom Jesus", "spots"],
] as const)("a link to a place in %s opens its list and marks it", async (kind, name, key) => {
  for (const px of [350, 1040]) {
    queryClient.clear();
    await open(px);
    const other = key === "hotels" ? "spots" : "hotels";
    tap(other);
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Plan/ }), { button: 0 });
    await waitFor(() => expect(lists()).toEqual([]));
    act(() => lookUp(kind, name));
    const list = await screen.findByTestId(`places-${key}`);
    const tag = await within(list).findByText("Your stop");
    // Sixth in the answer: it still makes the five shown.
    expect(within(list).getAllByRole("listitem")[0]).toContainElement(tag);
    expect(tag.closest("h4")).toHaveTextContent(name);
    expect(lists()).toHaveLength(px === 350 ? 1 : 2);
    cleanup();
  }
});

it("says when a search failed or found nothing, in its own list", async () => {
  answer = (q) =>
    /hotels/.test(q) ? (HttpResponse.json({}, { status: 500 }) as never) : found([]);
  await open(1040);
  ["hotels", "spots"].forEach(tap);
  expect(await screen.findByTestId("error-hotels")).toBeTruthy();
  expect(
    await within(screen.getByTestId("places-spots")).findByText("No sights found"),
  ).toBeTruthy();
  answer = () => found(NAMES.hotels);
  fireEvent.click(screen.getByTestId("button-retry-hotels"));
  expect(await screen.findByText("Inn 1")).toBeTruthy();
});

it("looks in the city they pick, and adds a find to that city's first day", async () => {
  const trip = useTripStore.getState().currentTrip as any;
  useTripStore.setState({
    currentTrip: {
      ...trip,
      days: 5,
      places: [
        { id: "g", name: "Goa", days: 2 },
        { id: "h", name: "Hampi, Karnataka", days: 2 },
        { id: "g2", name: "Goa, India", days: 1 },
      ],
      itinerary: [0, 1, 2, 3, 4].map((i) => ({ day: i + 1, dayIndex: i, activities: [] })),
    },
  } as any);
  const added: any[] = [];
  server.use(
    http.post("*/api/v1/trips/t1/itinerary/activity", async ({ request }) => {
      added.push(await request.json());
      return HttpResponse.json({});
    }),
  );
  render(
    <QueryClientProvider client={queryClient}>
      <TripDetail />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(lookUp).toBeTypeOf("function"));
  // Looking up a stop goes to the city its day is in.
  act(() => (lookUp as any)("hotels", "The Mandovi", 3));
  await waitFor(() => expect(asked).toEqual(["The Mandovi Hampi, Karnataka"]));
  expect(screen.getByTestId("button-places-city-Hampi")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click((await screen.findAllByTestId("button-add-place-to-itinerary"))[0]);
  await waitFor(() => expect(added[0]).toMatchObject({ dayIndex: 2 }));
  fireEvent.click(screen.getByTestId("button-places-city-Goa"));
  await waitFor(() => expect(asked.at(-1)).toBe("hotels near Goa"));
  expect((await screen.findAllByText("Add to day 1")).length).toBeGreaterThan(0);
  // Back in Goa on day 5, written another way: the same button.
  act(() => (lookUp as any)("hotels", "The Mandovi", 3));
  act(() => (lookUp as any)("hotels", "The Mandovi", 4));
  expect(screen.getByTestId("button-places-city-Goa")).toHaveAttribute("aria-pressed", "true");
});
