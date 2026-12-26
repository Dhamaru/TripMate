import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { apiRequest } from "../../client/src/lib/queryClient";
import { BudgetTracker } from "../../client/src/components/budget/BudgetTracker";

vi.mock("../../client/src/store", () => ({
  useTripStore: { getState: () => ({ fetchTrip: vi.fn() }) },
}));

vi.mock("../../client/src/lib/queryClient", async (original) => ({
  ...(await original<object>()),
  apiRequest: vi.fn(async () => new Response("{}")),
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
    return render(
      <QueryClientProvider client={qc}>
        <BudgetTracker trip={{ ...paris, ...over }} />
      </QueryClientProvider>,
    );
  }

  it("shows both currencies with the rate and its date, and calls nothing spare", () => {
    abroad();
    expect(screen.getByTestId("budget-both")).toHaveTextContent("about €1,000");
    expect(screen.getByTestId("budget-rate")).toHaveTextContent(
      "€1 is ₹100. Frankfurter's rate of 24 December.",
    );
    expect(screen.getByText("about ₹5,000")).toBeInTheDocument();
    expect(screen.getByTestId("not-included")).toHaveTextContent("Hotel and food aren't included");
    expect(screen.queryByText(/ left$/)).toBeNull();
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
