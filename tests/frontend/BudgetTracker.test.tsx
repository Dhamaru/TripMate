import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { apiRequest } from "../../client/src/lib/queryClient";
import { guessHomeCurrency } from "../../client/src/lib/homeCurrency";
import { BudgetTracker } from "../../client/src/components/budget/BudgetTracker";

vi.mock("../../client/src/store", () => ({
  useTripStore: { getState: () => ({ fetchTrip: vi.fn() }) },
}));

vi.mock("../../client/src/lib/queryClient", async (original) => ({
  ...(await original<object>()),
  apiRequest: vi.fn(async () => new Response("{}")),
}));

vi.mock("../../client/src/lib/homeCurrency", () => ({
  guessHomeCurrency: vi.fn(() => "USD"),
}));

const trip = {
  id: "t1",
  origin: "Delhi",
  destination: "Mumbai",
  currency: "INR",
  budget: 60000,
  transitEstimate: 28753,
  itinerary: [],
  expenses: [{ id: "e1", amount: 500, currency: "INR", category: "Food", description: "Lunch" }],
} as any;

function renderTracker(canEdit?: boolean) {
  const qc = new QueryClient({
    defaultOptions: { queries: { enabled: false, staleTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <BudgetTracker trip={trip} canEdit={canEdit} />
    </QueryClientProvider>,
  );
}

describe("BudgetTracker edit controls", () => {
  it("shows the estimate and edit controls to owners and editors", () => {
    renderTracker();
    expect(screen.getByTestId("transit-estimate")).toHaveTextContent("Delhi to Mumbai");
    expect(screen.getByTestId("button-remove-transit")).toBeInTheDocument();
    expect(screen.getByTestId("button-add-expense")).toBeInTheDocument();
    expect(screen.getAllByRole("button").length).toBeGreaterThan(3);
  });

  it("hides every edit control from view-only collaborators", () => {
    renderTracker(false);
    expect(screen.getByTestId("transit-estimate")).toBeInTheDocument();
    expect(screen.getByText("Lunch")).toBeInTheDocument();
    expect(screen.queryByTestId("button-remove-transit")).toBeNull();
    expect(screen.queryByTestId("button-add-expense")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});

describe("BudgetTracker abroad", () => {
  const paris = {
    id: "t2",
    destination: "Paris",
    days: 3,
    currency: "INR",
    budget: 100000,
    itinerary: [],
    expenses: [{ id: "e1", amount: 50, currency: "EUR", category: "Shopping", description: "Mug" }],
    costBreakdown: { note: "kept" },
  } as any;

  function abroad(over = {}, rate = true) {
    const qc = new QueryClient({
      defaultOptions: { queries: { enabled: false, staleTime: Infinity } },
    });
    qc.setQueryData(["/api/v1/geocode", "Paris"], [{ address: { country_code: "fr" } }]);
    if (rate)
      qc.setQueryData(["/api/v1/currency", "trip", "EUR", "INR"], {
        rate: 100,
        date: "2026-12-24",
      });
    qc.setQueryData(["/api/v1/currency", "trip", "INR", "EUR"], { rate: 0.01, date: "2026-12-24" });
    return render(
      <QueryClientProvider client={qc}>
        <BudgetTracker trip={{ ...paris, ...over }} />
      </QueryClientProvider>,
    );
  }

  it("shows both currencies with the rate and its date, and calls nothing spare", () => {
    abroad();
    expect(screen.getByTestId("budget-both")).toHaveTextContent("€1,000");
    expect(screen.getByTestId("budget-rate")).toHaveTextContent(
      "€1 is ₹100. Frankfurter's rate of 24 December.",
    );
    expect(screen.getByText("Mug").closest("li")).toHaveTextContent("₹5,000€50");
    expect(screen.getByTestId("not-included")).toHaveTextContent("Hotel and food aren't included");
    expect(screen.queryByText(/ left$/)).toBeNull();
  });

  const row = (name: string) => screen.getByTestId(`spend-${name}`);
  const bar = (name: string) => row(name).querySelector<HTMLElement>(".meter > *")!.style.width;

  it("leads with rupees on a trip kept in euros, at the total's rate", () => {
    vi.mocked(guessHomeCurrency).mockReturnValue("INR");
    const stops = [
      { type: "museum", entryFee: 30 },
      { type: "restaurant", cost: 20 },
    ];
    abroad({ currency: "EUR", budget: 1000, itinerary: [{ activities: stops }] });
    expect(screen.getByTestId("budget-rate")).toHaveTextContent("€1 is ₹100.");
    expect(screen.getByRole("heading", { name: "₹1,00,000 budget" })).toBeInTheDocument();
    expect(screen.getByTestId("budget-split")).toHaveTextContent(
      "Estimated, not paid yet₹5,000 (€50)Spent₹5,000 (€50)",
    );
    expect(screen.getByTestId("not-included")).toHaveTextContent(
      "Hotel isn't included and only some meals are counted, so",
    );
    expect(row("Activities")).toHaveTextContent("₹3,000€30, 30%Estimated");
    expect(row("Shopping")).toHaveTextContent("₹5,000€50, 50%Spent");
    // Each bar is a share of the total, not of the biggest row.
    expect([bar("Activities"), bar("Food"), bar("Shopping")]).toEqual(["30%", "20%", "50%"]);
    // A priced lunch is food, and one lunch isn't all of it.
    expect(row("Food")).toHaveTextContent("₹2,000€20, 20%EstimatedOnly some meals");
    expect(row("Accommodation")).toHaveTextContent("Not includedWe don't have room prices");
    expect(row("Accommodation").querySelector(".meter")).toBeNull();
    vi.mocked(guessHomeCurrency).mockReturnValue("USD");
  });

  it("never calls food it counted left out, or an estimate spent", () => {
    const lunches = [900, 900, 900].map((cost) => ({ type: "restaurant", cost }));
    abroad({ days: 5, budget: 0, expenses: [], itinerary: [{ activities: lunches }] });
    expect(screen.getByRole("heading", { name: "₹2,700 estimated" })).toBeInTheDocument();
    expect(row("Food")).toHaveTextContent("₹2,700€27, 100%Estimated");
    expect(screen.getByTestId("not-included")).not.toHaveTextContent(/food/i);
    expect(screen.getByTestId("budget-split")).toHaveTextContent("Spent₹0");
    expect(document.body).not.toHaveTextContent("so far");
  });

  it("counts tickets for everyone going", () => {
    abroad({ groupSize: "2", itinerary: [{ activities: [{ type: "museum", entryFee: 2200 }] }] });
    expect(row("Activities")).toHaveTextContent("₹4,400€44");
    expect(screen.getByTestId("counted-for")).toHaveTextContent("for 2 people");
  });

  it("drops the not-included rows once there are figures", () => {
    abroad({ costBreakdown: { ownHotel: 40000, ownFood: 15000 } });
    expect(row("Accommodation")).toHaveTextContent("₹40,000€400, 67%");
    expect(screen.queryByText("Not included")).toBeNull();
  });

  it("saves your own figures beside what was already there", async () => {
    abroad();
    fireEvent.click(screen.getByTestId("button-own-figures"));
    fireEvent.change(screen.getByLabelText("Hotel (₹)"), { target: { value: "40000" } });
    fireEvent.change(screen.getByLabelText("Food (₹)"), { target: { value: "0" } });
    fireEvent.submit(screen.getByTestId("own-figures"));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith("PUT", "/api/v1/trips/t2", {
        costBreakdown: { note: "kept", ownHotel: 40000, ownFood: 0 },
      }),
    );
  });

  it("says what's left once both have a figure", () => {
    abroad({ costBreakdown: { ownHotel: 40000, ownFood: 15000 } });
    expect(screen.getByRole("heading", { name: "₹40,000 left" })).toBeInTheDocument();
  });

  it("lets an expense be entered in either currency", () => {
    abroad();
    fireEvent.click(screen.getByTestId("button-add-expense"));
    fireEvent.click(screen.getByTestId(/-in-EUR$/));
    fireEvent.change(screen.getByLabelText("Amount (€)"), { target: { value: "12.5" } });
    expect(screen.getByText("about ₹1,250")).toBeInTheDocument();
  });
});

describe("BudgetTracker saving", () => {
  it("a double tap on Save expense saves it once", async () => {
    let finish = (_: Response) => {};
    vi.mocked(apiRequest).mockClear();
    vi.mocked(apiRequest).mockImplementationOnce(
      () => new Promise<Response>((resolve) => (finish = resolve)),
    );
    renderTracker();
    fireEvent.click(screen.getByTestId("button-add-expense"));
    fireEvent.change(document.getElementById("expense-amount")!, { target: { value: "250" } });
    const what = document.querySelector<HTMLInputElement>("form input:not([type=number])")!;
    fireEvent.change(what, { target: { value: "Taxi" } });
    const save = screen.getByRole("button", { name: "Save expense" });
    fireEvent.submit(save.closest("form")!);
    fireEvent.submit(save.closest("form")!);
    expect(save).toBeDisabled();
    finish(new Response("{}"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save expense" })).toBeNull());
    expect(vi.mocked(apiRequest)).toHaveBeenCalledTimes(1);
  });
});
