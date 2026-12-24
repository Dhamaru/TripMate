import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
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

  it("should greet the user by first name", () => {
    show();
    expect(screen.getByRole("heading", { name: /Dhamaru's trips/i })).toBeInTheDocument();
  });

  it("should show a call to action to plan a new trip when there are no trips", () => {
    show();
    // getByText(/Plan your first trip/i) used to match this button alone,
    // but the empty-dashboard feature-spotlight section's own subtitle
    // ("...once you plan your first trip.") now contains the same phrase,
    // so a loose text match finds two elements. Target the button itself.
    expect(screen.getByRole("button", { name: /Plan your first trip/i })).toBeInTheDocument();
  });
});
