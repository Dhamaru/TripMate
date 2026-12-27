import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TripDetail from "../../client/src/pages/TripDetail";
import { guessHomeCurrency } from "../../client/src/lib/homeCurrency";
import { useAuthStore, useTripStore } from "../../client/src/store";
import { votingView } from "../../server/utils/votingView";

vi.mock("wouter", async (original) => ({
  ...(await original<object>()),
  useParams: () => ({ id: "trip-123" }),
}));
vi.mock("../../client/src/store", () => ({
  useTripStore: vi.fn(),
  useAuthStore: vi.fn(),
  useAgentStore: vi.fn(() => ({ setContext: vi.fn() })),
}));
vi.mock("../../client/src/lib/homeCurrency", () => ({ guessHomeCurrency: vi.fn(() => "INR") }));

const dinner = (cost: number) => ({ id: "d", title: "Dinner", type: "restaurant", cost });
const ticket = (id: string, entryFee: number) => ({ id, title: id, type: "sightseeing", entryFee });
const hotel = (cost: number) => ({ id: "h", title: "Hotel", type: "hotel", cost });
const train = (cost: number) => ({ id: "t", title: "Train", type: "train", cost });

const trip = (over: object) => ({
  id: "trip-123",
  userId: "u1",
  destination: "Goa",
  currency: "INR",
  days: 2,
  groupSize: 4,
  expenses: [],
  ...over,
});

/** What each screen says about the same trip. */
async function everywhere(t: ReturnType<typeof trip> & { itinerary: any[] }) {
  vi.mocked(guessHomeCurrency).mockReturnValue(t.currency);
  vi.mocked(useAuthStore).mockReturnValue({ user: { id: "u1" }, isAuthenticated: true } as any);
  vi.mocked(useTripStore).mockReturnValue({ currentTrip: t, fetchTrip: vi.fn() } as any);
  const page = (tab: string) => {
    window.history.replaceState(null, "", `/app/trips/trip-123?tab=${tab}`);
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
    render(
      <QueryClientProvider client={client}>
        <TripDetail />
      </QueryClientProvider>,
    );
  };
  page("budget");
  const budget = (await screen.findByTestId("counted-for")).textContent;
  const split = screen.getByTestId("budget-split").textContent;
  cleanup();
  page("overview");
  const details = (await screen.findByText("Estimated cost")).nextElementSibling!.textContent;
  const closed = { ...t, voting: { closedAt: new Date(), toDecide: [], skipped: [] } };
  const { voting } = votingView(closed, (a) => a) as any;
  return { budget, split, details, each: voting.each };
}

afterEach(() => window.history.replaceState(null, "", "/"));

describe("Budget, Details and cost each agree", () => {
  it("₹400 dinner for 4 in India is ₹1,600, ₹400 each", async () => {
    const said = await everywhere(trip({ itinerary: [{ activities: [dinner(400)] }] }) as any);
    expect(said.budget).toContain("The total is ₹1,600 for all 4 people.");
    expect(said.split).toContain("₹1,600");
    expect(said.details).toContain("₹1,600");
    expect(said.each).toMatchObject({ amount: 400, people: 4, currency: "INR" });
  });

  it("₹50 and ₹25 tickets for 2 are ₹75 each", async () => {
    const activities = [ticket("Basilica of Bom Jesus", 50), ticket("Fort Aguada", 25)];
    const said = await everywhere(trip({ groupSize: 2, itinerary: [{ activities }] }) as any);
    expect(said.budget).toContain("The total is ₹150 for all 2 people.");
    expect(said.details).toContain("₹150");
    expect(said.each).toMatchObject({ amount: 75, people: 2, currency: "INR" });
  });

  it.each([
    ["in India", "Goa", "INR", "₹"],
    ["abroad", "Paris", "EUR", "€"],
  ])("counts a hotel and a train once for 4 people %s", async (_, destination, currency, sign) => {
    const activities = [dinner(20), ticket("Museum", 30), hotel(400), train(100)];
    const said = await everywhere(
      trip({ destination, currency, itinerary: [{ activities }] }) as any,
    );
    // (20 + 30) x 4 + 400 + 100
    expect(said.budget).toContain(`The total is ${sign}700 for all 4 people.`);
    expect(said.details).toContain(`${sign}700`);
    expect(said.each).toMatchObject({ amount: 175, people: 4, currency });
  });

  it("doesn't multiply again on a drafted trip, whose costs are for the group already", async () => {
    const costBreakdown = {
      gettingThere: 0,
      accommodation: 4000,
      food: 3200,
      transport: 800,
      misc: 0,
    };
    const activities = [dinner(400), { ...hotel(4000), type: "accommodation" }];
    const said = await everywhere(trip({ costBreakdown, itinerary: [{ activities }] }) as any);
    expect(said.budget).toContain("The total is ₹8,000 for all 4 people.");
    expect(said.details).toContain("₹8,000");
    expect(said.each).toMatchObject({ amount: 2000, people: 4 });
  });
});
