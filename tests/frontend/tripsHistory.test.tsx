import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import TripsHistory from "@/pages/TripsHistory";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));

const trips = (n: number) =>
  ["Goa", "Jaipur", "Manali", "Ooty", "Munnar"]
    .slice(0, n)
    .map((destination, i) => ({ id: `t${i}`, destination, days: 2, status: "planning" }));

it("offers search, Show and Order from five trips, and drops the filter below that", async () => {
  queryClient.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
  queryClient.setQueryData(["/api/v1/trips"], trips(5));
  render(
    <QueryClientProvider client={queryClient}>
      <TripsHistory />
    </QueryClientProvider>,
  );
  for (const label of ["Find a trip", "Show", "Order"])
    expect(screen.getByLabelText(label)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Find a trip"), { target: { value: "goa" } });
  expect(screen.getAllByRole("article")).toHaveLength(1);

  act(() => void queryClient.setQueryData(["/api/v1/trips"], trips(4)));
  await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(4));
  for (const label of ["Find a trip", "Show", "Order"])
    expect(screen.queryByLabelText(label)).toBeNull();
});
