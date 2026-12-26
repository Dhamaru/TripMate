import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Home from "../../client/src/pages/Home";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore, useTripStore } from "../../client/src/store";

// The dashboard page is Home.tsx now (Dashboard.tsx no longer exists).
// It uses wouter, not react-router-dom (never a dependency here), and
// wouter's useLocation/Link work standalone without a Provider wrapper.

vi.mock("../../client/src/store", () => ({
  useAuthStore: vi.fn(),
  useTripStore: vi.fn(),
  // Home.tsx's "Ask Atlas anything" spotlight card selects toggleChat via
  // useAgentStore((s) => s.toggleChat) — the mock just needs to exist and
  // be callable with a selector; neither test here clicks the card.
  useAgentStore: vi.fn((selector: (state: { toggleChat: () => void }) => unknown) =>
    selector({ toggleChat: vi.fn() }),
  ),
}));

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Home />
    </QueryClientProvider>,
  );

describe("Home (Dashboard) Page", () => {
  beforeEach(() => {
    vi.mocked(useAuthStore).mockReturnValue({
      user: { firstName: "Dhamaru", lastName: "K", email: "traveler@example.com" },
    } as unknown as ReturnType<typeof useAuthStore>);
    vi.mocked(useTripStore).mockReturnValue({
      trips: [],
      isLoading: false,
      error: null,
      fetchTrips: vi.fn(),
    } as unknown as ReturnType<typeof useTripStore>);
  });

  it("asks where to, with real places to tap and no feature list", () => {
    history.replaceState(null, "", "/app/home");
    show();
    expect(screen.getByRole("heading", { name: "Where to?" })).toBeInTheDocument();
    const tiles = screen.getByRole("list", { name: "Places to start with" });
    expect([...tiles.querySelectorAll("span")].map((t) => t.textContent)).toEqual([
      "Goa",
      "Jaipur",
      "Bali",
      "Tokyo",
      "Paris",
    ]);
    expect(screen.getByTestId("city-London")).toHaveAttribute(
      "href",
      "/app/planner?destination=London",
    );
    expect(screen.queryByText("Keep a journal")).toBeNull();
    fireEvent.change(screen.getByTestId("home-destination"), { target: { value: " Hampi " } });
    fireEvent.click(screen.getByTestId("button-plan-it"));
    expect(location.pathname + location.search).toBe("/app/planner?destination=Hampi");
  });

  it("opens on the trip: the glance, then the plan, then a small new-trip form", () => {
    history.replaceState(null, "", "/app/home");
    vi.mocked(useTripStore).mockReturnValue({
      trips: [{ id: "t1", destination: "Goa", status: "planning", days: 2, itinerary: [] }],
      isLoading: false,
      error: null,
      fetchTrips: vi.fn(),
    } as unknown as ReturnType<typeof useTripStore>);
    show();
    expect(screen.getByRole("link", { name: "Open trip" })).toBeInTheDocument();
    expect(screen.queryByTestId("tile-Goa")).toBeNull();
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Goa",
      "At a glance",
      "Day 1",
      "New trip",
    ]);
    // Only the organiser can hand out the invite link.
    expect(screen.queryByTestId("glance-invite")).toBeNull();
    fireEvent.change(screen.getByLabelText("Where to?"), { target: { value: "Hampi" } });
    fireEvent.click(screen.getByTestId("button-plan-it"));
    expect(location.pathname + location.search).toBe("/app/planner?destination=Hampi");
  });

  it("greets by name while trips load", () => {
    vi.mocked(useTripStore).mockReturnValue({
      trips: [],
      isLoading: true,
      error: null,
      fetchTrips: vi.fn(),
    } as unknown as ReturnType<typeof useTripStore>);
    show();
    expect(screen.getByRole("heading", { name: /Dhamaru's trips/i })).toBeInTheDocument();
  });

  it("gives the organiser one highlighted button, the invite link beside the people", () => {
    vi.mocked(useAuthStore).mockImplementation(((pick?: (s: unknown) => unknown) => {
      const state = { user: { id: "u1", firstName: "Asha" } };
      return pick ? pick(state) : state;
    }) as unknown as typeof useAuthStore);
    vi.mocked(useTripStore).mockReturnValue({
      trips: [
        { id: "t1", userId: "u1", destination: "Goa", status: "planning", days: 2, itinerary: [] },
      ],
      isLoading: false,
      error: null,
      fetchTrips: vi.fn(),
    } as unknown as ReturnType<typeof useTripStore>);
    const { container } = show();
    const red = container.querySelectorAll(".btn-main");
    expect([...red].map((b) => b.textContent)).toEqual(["Copy invite link"]);
    expect(red[0].closest("section")?.querySelector(".crew")).toBeTruthy();
  });
});
