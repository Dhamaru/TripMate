/** What a stop says about its price and the way there, on trips already saved. */
import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ItineraryManager } from "@/components/itinerary/ItineraryManager";
import { useAuthStore } from "@/store";

const leg = (mode: string, travel_time_minutes: number, distance_km: number) => ({
  mode,
  travel_time_minutes,
  distance_km,
  from: "A",
  to: "B",
});
const show = (activities: any[]) => {
  globalThis.fetch = vi.fn(async () => new Response("{}")) as any;
  useAuthStore.setState({ user: { id: "u1" } as any });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ItineraryManager
        solo
        trip={
          {
            id: "t1",
            userId: "u1",
            destination: "Gran Sabana",
            currency: "INR",
            days: 1,
            itinerary: [{ day: 1, dayIndex: 0, activities }],
          } as any
        }
      />
    </QueryClientProvider>,
  );
  return (id: string) => document.getElementById(`spot-${id}`)!.textContent!;
};

it("says when a meal's price isn't known, and never that a stop is free", () => {
  const text = show([
    { id: "a", title: "Nova Opção", type: "restaurant", cost: 0 },
    { id: "b", title: "Alfredo's", type: "cafe" },
    { id: "c", title: "Tumá Serö", type: "restaurant", cost: 650 },
    { id: "e", title: "Added from Places", type: "food" },
    { id: "d", title: "Salto Kamá", type: "park", entryFee: 0 },
  ]);
  expect(text("a")).toContain("price not known");
  expect(text("b")).toContain("price not known");
  expect(text("e")).toContain("price not known");
  expect(text("c")).toContain("650");
  expect(text("c")).not.toContain("not known");
  expect(text("d")).not.toContain("not known");
  expect(screen.queryByText(/\bfree\b/i)).toBeNull();
});

it("asks to check a stop only when it's further than a day trip", () => {
  const text = show([
    { id: "a", title: "A", type: "park", routeFromPrevious: leg("taxi", 1809, 897) },
    // Saved with the old estimate: 30 km/h all the way.
    { id: "b", title: "B", type: "park", routeFromPrevious: leg("taxi", 371, 178) },
    { id: "c", title: "C", type: "park", routeFromPrevious: leg("walk", 9, 0.7) },
    { id: "d", title: "D", type: "park", routeFromPrevious: leg("taxi", 1809, 0) },
  ]);
  expect(text("a")).toContain("far from the last stop, check this place");
  expect(text("a")).not.toMatch(/1809|taxi/);
  expect(text("d")).toContain("far from the last stop, check this place");
  expect(text("b")).toContain("about 253 min by taxi from the last stop");
  expect(text("c")).toContain("about 9 min on foot from the last stop");
});
