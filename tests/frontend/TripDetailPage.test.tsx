import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TripDetail from "../../client/src/pages/TripDetail";
import { useTripStore, useAuthStore, useAgentStore } from "../../client/src/store";

// TripDetail reads the :id param via wouter's useParams (not react-router-dom,
// never a dependency here) and trip data from useTripStore().currentTrip
// (not "activeTrip"). The header renders destination/days/budget, not
// startDate/endDate — there's no date text on this view.
vi.mock("wouter", async () => {
  const actual = await vi.importActual<typeof import("wouter")>("wouter");
  return {
    ...actual,
    useParams: () => ({ id: "trip-123" }),
  };
});

vi.mock("../../client/src/store", () => ({
  useTripStore: vi.fn(),
  useAuthStore: vi.fn(),
  useAgentStore: vi.fn(() => ({ setContext: vi.fn() })),
}));

function renderTripDetail() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TripDetail />
    </QueryClientProvider>,
  );
}

describe("TripDetailPage", () => {
  it("should render trip details for a specific ID", () => {
    vi.mocked(useAuthStore).mockReturnValue({
      user: { firstName: "Test" },
      isLoading: false,
      isAuthenticated: true,
    } as any);
    vi.mocked(useTripStore).mockReturnValue({
      currentTrip: {
        id: "trip-123",
        destination: "Tokyo",
        days: 6,
        budget: 1500,
        groupSize: 2,
        travelStyle: "cultural",
        itinerary: [],
      },
      fetchTrip: vi.fn(),
      isLoading: false,
      error: null,
      deleteTrip: vi.fn(),
    } as any);

    renderTripDetail();

    expect(screen.getByTestId("trip-title")).toHaveTextContent("Tokyo");
    // "6 days" appears both in the header and the stats grid
    expect(screen.getAllByText(/6 days/i).length).toBeGreaterThan(0);
  });

  it("shows what needs the organiser: votes left, top picks, days and edit tools", () => {
    vi.mocked(useAuthStore).mockReturnValue({
      user: { id: "u1", firstName: "Asha" },
      isLoading: false,
      isAuthenticated: true,
    } as any);
    const spot = (id: string, votes: number, myVote: number) => ({
      id,
      title: `Spot ${id}`,
      time: "09:00",
      type: "museum",
      votes,
      myVote,
    });
    vi.mocked(useTripStore).mockReturnValue({
      currentTrip: {
        id: "trip-123",
        userId: "u1",
        destination: "Goa",
        collaborators: [{ userId: "u2", role: "viewer" }],
        days: 2,
        itinerary: [
          { day: 1, dayIndex: 0, activities: [spot("a", 1, 1), spot("b", 3, 0)] },
          { day: 2, dayIndex: 1, activities: [spot("c", -1, 0)] },
        ],
      },
      fetchTrip: vi.fn(),
      isLoading: false,
      error: null,
    } as any);
    Element.prototype.scrollIntoView = vi.fn();

    renderTripDetail();

    expect(screen.getByTestId("vote-progress")).toHaveTextContent("1 of 3 voted");
    // Best score first; a spot people are skipping is never a pick.
    expect(
      within(screen.getByTestId("top-picks"))
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Spot bDay 13 in", "Spot aDay 11 in"]);
    expect(
      within(screen.getByRole("navigation", { name: "Days" }))
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Day 12 spots", "Day 21 spot"]);

    // The jump lands on the first spot without a vote.
    fireEvent.click(screen.getByTestId("vote-jump"));
    expect(screen.getByTestId("vote-in-b")).toHaveFocus();

    // Editing is one tap away on every row, and still all there.
    expect(screen.queryByTestId("button-edit-activity-b")).toBeNull();
    fireEvent.click(screen.getByTestId("button-spot-tools-b"));
    for (const tool of ["button-edit-activity-b", "button-delete-activity-b", "drag-activity-b"]) {
      expect(screen.getByTestId(tool)).toBeInTheDocument();
    }
  });

  it("hides everything about voting when you are the only one going", () => {
    vi.mocked(useAuthStore).mockReturnValue({
      user: { id: "u1", firstName: "Asha" },
      isLoading: false,
      isAuthenticated: true,
    } as any);
    vi.mocked(useTripStore).mockReturnValue({
      currentTrip: {
        id: "trip-123",
        userId: "u1",
        destination: "Goa",
        collaborators: [],
        days: 1,
        itinerary: [
          {
            day: 1,
            dayIndex: 0,
            activities: [{ id: "a", title: "Fort", type: "museum", votes: 1, myVote: 1 }],
          },
        ],
      },
      fetchTrip: vi.fn(),
      isLoading: false,
      error: null,
    } as any);

    renderTripDetail();

    for (const gone of [
      "vote-progress",
      "vote-jump",
      "top-picks",
      "who-is-in",
      "vote-in-a",
      "vote-count-a",
    ]) {
      expect(screen.queryByTestId(gone)).toBeNull();
    }
    expect(screen.getByTestId("button-trip-team")).toHaveTextContent("Invite friends");
    expect(screen.getByTestId("button-spot-tools-a")).toBeInTheDocument();
    expect(screen.getByTestId("button-add-activity-0")).toBeInTheDocument();
  });

  it("should show loading state", () => {
    vi.mocked(useAuthStore).mockReturnValue({
      user: null,
      isLoading: false,
      isAuthenticated: true,
    } as any);
    vi.mocked(useTripStore).mockReturnValue({
      currentTrip: null,
      fetchTrip: vi.fn(),
      isLoading: true,
      error: null,
      deleteTrip: vi.fn(),
    } as any);

    renderTripDetail();

    expect(screen.getByText(/Opening your trip/i)).toBeInTheDocument();
  });

  it("the edit form keeps dates and days in step, and can clear the budget and dates", async () => {
    vi.mocked(useAuthStore).mockReturnValue({
      user: { id: "u1", firstName: "Asha" },
      isLoading: false,
      isAuthenticated: true,
    } as any);
    vi.mocked(useTripStore).mockReturnValue({
      currentTrip: {
        id: "trip-123",
        userId: "u1",
        destination: "Goa",
        days: 3,
        budget: 9000,
        groupSize: 2,
        travelStyle: "standard",
        travelStyles: ["standard"],
        startDate: "2027-03-01T00:00:00.000Z",
        endDate: "2027-03-03T00:00:00.000Z",
        itinerary: [],
      },
      fetchTrip: vi.fn(),
      isLoading: false,
      error: null,
    } as any);
    window.history.replaceState({}, "", "?edit=1");
    const sent: any[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      if (init?.method === "PUT") sent.push(JSON.parse(String(init.body)));
      return new Response("[]", { headers: { "Content-Type": "application/json" } });
    });

    renderTripDetail();
    const field = (id: string) => screen.getByTestId<HTMLInputElement>(`input-edit-${id}`);
    const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });

    type("start-date", "2027-03-10");
    expect(field("end-date").value).toBe("2027-03-12");
    type("duration", "5");
    expect(field("end-date").value).toBe("2027-03-14");
    type("duration", "99999999999");
    expect(field("end-date").value).toBe("2027-03-14");
    type("end-date", "2027-03-11");
    expect(field("duration").value).toBe("2");

    type("start-date", "");
    type("budget", "");
    expect(field("end-date").value).toBe("");
    fireEvent.submit(screen.getByTestId("trip-edit-form"));
    await waitFor(() => expect(sent).toHaveLength(1));
    // And nothing else: a friend may have changed the rest since the form opened.
    expect(sent[0]).toEqual({ budget: 0, days: 2, startDate: null, endDate: null });
    fetchSpy.mockRestore();
    window.history.replaceState({}, "", "/");
  });
});
