import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { CurrencyConverter } from "@/components/CurrencyConverter";

vi.mock("@/lib/homeCurrency", () => ({ guessHomeCurrency: () => "INR" }));

let calls = 0;
function open(rate: () => Response) {
  calls = 0;
  server.use(
    http.get("*/api/v1/currency/history", () => HttpResponse.json([])),
    http.get("*/api/v1/currency", () => {
      calls++;
      return rate();
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CurrencyConverter />
    </QueryClientProvider>,
  );
}
const type = (id: string, value: string) =>
  fireEvent.change(screen.getByTestId(id), { target: { value } });

describe("CurrencyConverter", () => {
  beforeEach(() => localStorage.clear());

  it("converts a trip budget on its own, apart from the amount", async () => {
    open(() => HttpResponse.json({ rate: 80.5, disclaimer: "Today" }));
    await waitFor(() =>
      expect(screen.getByTestId("conversion-result")).toHaveTextContent("₹8,050"),
    );

    type("input-budget", "5001");
    // Whole units, as the old Budget tab showed.
    expect(screen.getByTestId("budget-result")).toHaveTextContent("₹4,02,581");
    expect(screen.getByLabelText("Trip budget in USD")).toHaveValue(5001);

    // Checking a price, or clearing it, leaves the budget alone.
    type("input-amount", "2");
    expect(screen.getByTestId("conversion-result")).toHaveTextContent("₹161");
    type("input-amount", "");
    expect(screen.queryByTestId("conversion-result")).toBeNull();
    expect(screen.getByTestId("budget-result")).toHaveTextContent("₹4,02,581");
    expect(calls).toBe(1);
  });

  it("ignores an empty or negative budget", async () => {
    open(() => HttpResponse.json({ rate: 80, disclaimer: "Today" }));
    await screen.findByTestId("conversion-result");
    type("input-budget", "-5");
    expect(screen.getByTestId("budget-result")).toHaveTextContent("Optional");
  });

  it("uses the last saved rate for both when the rate can't be fetched", async () => {
    localStorage.setItem("currency_rate_USD_INR", JSON.stringify({ rate: 82 }));
    open(() => HttpResponse.json({ error: "down" }, { status: 500 }));
    await waitFor(() =>
      expect(screen.getByTestId("conversion-result")).toHaveTextContent("₹8,200"),
    );
    type("input-budget", "1000");
    expect(screen.getByTestId("budget-result")).toHaveTextContent("₹82,000");
    expect(screen.getByTestId("conversion-result")).toHaveTextContent("last rate we saved.");
  });

  it("says which day a saved rate is from, without guessing why today's is missing", async () => {
    const timestamp = new Date(2026, 11, 20).getTime();
    localStorage.setItem("currency_rate_USD_INR", JSON.stringify({ rate: 82, timestamp }));
    open(() => HttpResponse.json({ error: "down" }, { status: 500 }));
    const result = await screen.findByTestId("conversion-result");
    expect(result).toHaveTextContent("the last rate we saved, on 20 December 2026.");
    expect(result).not.toHaveTextContent(/offline/i);
  });
});
