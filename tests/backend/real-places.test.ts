/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { addLegs, dropStandIns, isStandIn, spreadOver } from "../../shared/realPlaces";
import { plannedSpending } from "../../shared/tripCost";
import { planFromPlaces } from "../../client/src/lib/devicePlan";
import { isValidPlanLike } from "../../client/src/lib/planParser";

const found = (name: string, i: number, types = ["tourist_attraction"]) => ({
  name,
  types,
  formatted_address: `${name}, Vadodara`,
  geometry: { location: { lat: 22.3 + i / 100, lng: 73.18 } },
});
const backup = async (sights: any[], eats: any[], days: number) => {
  server.use(
    http.get("https://nominatim.openstreetmap.org/search", () =>
      HttpResponse.json([{ lat: "22.3072", lon: "73.1812", display_name: "Vadodara, India" }]),
    ),
  );
  const svc: any = new AiUtilitiesService();
  svc.searchPlaces = vi.fn(async (q: string) =>
    q.includes("restaurants") ? eats : q.includes("hotels") ? [] : sights,
  );
  return svc.generateFallbackTrip({ destination: "Vadodara", days, persons: 1, typeOfTrip: "" });
};
const names = (plan: any) =>
  plan.itinerary.flatMap((d: any) => d.activities.map((a: any) => a.title));
afterEach(() => vi.restoreAllMocks());

describe("only real places", () => {
  it("knows a stand-in from a place", () => {
    for (const n of ["City Museum", "the Grand Temple", "Central Park", "Local Restaurant", ""])
      expect(isStandIn(n, "Vadodara"), n).toBe(true);
    expect(isStandIn("Central Park", "New York")).toBe(false);
    for (const n of ["Laxmi Vilas Palace", "Baroda Museum", "Sayaji Baug"])
      expect(isStandIn(n, "Vadodara"), n).toBe(false);
    const plan: any = {
      destination: "Vadodara",
      itinerary: [{ activities: [{ title: "City Museum" }, { title: "Sayaji Baug" }] }],
    };
    expect(names(dropStandIns(plan))).toEqual(["Sayaji Baug"]);
    expect(plan.fewPlaces).toBe(true);
  });

  it("spreads what there is over the days and never repeats it", () => {
    expect(spreadOver([1, 2, 3, 4, 5], 3, 2)).toEqual([[1], [2, 3], [4, 5]]);
    expect(spreadOver([1, 2, 3], 1, 2)).toEqual([[1, 2]]);
    expect(spreadOver([1], 2, 2).flat()).toEqual([1]);
  });

  it("backup planner: fewer stops when places run out, and it says so", async () => {
    const plan = await backup(
      [found("Laxmi Vilas Palace", 1), found("Sayaji Baug", 2), found("Hotel X", 3, ["lodging"])],
      [found("Mandap", 4, ["restaurant"])],
      4,
    );
    expect(names(plan).sort()).toEqual(["Laxmi Vilas Palace", "Mandap", "Sayaji Baug"]);
    expect(plan.itinerary).toHaveLength(4);
    expect(plan.fewPlaces).toBe(true);
    expect(isValidPlanLike(plan)).toBe(true);
    expect(JSON.stringify(plan)).not.toMatch(/"from":"Hotel"|Local (Dish|Breakfast)|Center/);
  });

  it("backup planner: no plan at all when nothing real was found", async () => {
    expect(await backup([], [], 3)).toEqual({ error: "no_places", destination: "Vadodara" });
  });

  it("on-device planner: same rules", () => {
    const at = (name: string, i: number) => ({ name, address: "", lat: 22.3 + i / 100, lon: 73.1 });
    expect(planFromPlaces([], [], 3)).toBeNull();
    const plan = planFromPlaces([at("A", 1), at("B", 2), at("A", 1)], [at("Mandap", 1)], 2)!;
    expect(names(plan).sort()).toEqual(["A", "B", "Mandap"]);
    expect(plan.fewPlaces).toBe(true);
  });

  it("legs are only drawn between stops we can place", () => {
    const stops: any[] = [
      { title: "A", lat: 22.3, lon: 73.18, routeFromPrevious: { from: "Hotel" } },
      { title: "B", lat: 22.3, lon: 73.22 },
      { title: "C" },
      { title: "D", lat: 22.3, lon: 73.18 },
    ];
    addLegs(stops);
    expect(stops.map((s) => s.routeFromPrevious?.from)).toEqual([
      undefined,
      "A",
      undefined,
      undefined,
    ]);
    expect(stops[1].routeFromPrevious).toMatchObject({ mode: "taxi", distance_km: 4.12 });
  });
});

describe("no made-up answers when a service is down", () => {
  const down = () => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  afterEach(() => vi.unstubAllGlobals());

  it("weather, exchange rates, tips and quiet places all say so", async () => {
    down();
    const svc = new AiUtilitiesService();
    await expect(svc.weather("Down-town")).rejects.toMatchObject({ statusCode: 503 });
    await expect(svc.currency(10, "USD", "INR", "2026-12-25")).rejects.toMatchObject({
      statusCode: 503,
    });
    await expect(svc.getTravelHacks("Downtown")).rejects.toMatchObject({ statusCode: 503 });
    await expect(svc.getQuietPlaceSuggestions("Downtown")).rejects.toMatchObject({
      statusCode: 503,
    });
  });
});

describe("budget of a saved trip", () => {
  const trip = {
    budget: 20000,
    days: 7,
    currency: "INR",
    groupSize: 2,
    transitEstimate: 1480,
    costBreakdown: {
      accommodation: 10560,
      food: 3570,
      transport: 700,
      gettingThere: 1480,
      activities: 1040,
      misc: 1735,
    },
    itinerary: [{ activities: [{ type: "museum", entryFee: 520 }] }],
  };
  const paid = (category: string, amount: number) => ({ category, amount, currency: "INR" });

  it("matches the draft, and never counts a paid hotel twice", () => {
    expect(plannedSpending(trip, [])!.total).toBe(19085);
    expect(plannedSpending(trip, [paid("Accommodation", 9000)])!.total).toBe(19085);
    expect(plannedSpending(trip, [paid("Accommodation", 12000)])!.total).toBe(20525);
    expect(plannedSpending({ ...trip, costBreakdown: { total: 5 } }, [])).toBeNull();
  });

  it("doesn't say you're overspending before the trip starts", async () => {
    const f = await new AiUtilitiesService().getBudgetForecast({ ...trip, expenses: [] });
    expect(f).toMatchObject({ burnRate: 0, estimatedFinalCost: 19085, alerts: [], pivots: [] });
  });

  describe("how fast the money goes", () => {
    const day = 86_400_000;
    const from = (days: number) => new Date(Date.now() + days * day);
    const going = { currency: "EUR", budget: 1000, days: 10, groupSize: 2, startDate: from(-1.5) };
    const spent = (amount: number, more: object = {}) => ({
      category: "Food",
      amount,
      currency: "EUR",
      date: from(-1),
      ...more,
    });
    const forecast = (expenses: object[], more: object = {}) =>
      new AiUtilitiesService().getBudgetForecast({ ...going, ...more, expenses });

    it("never adds rupees to euros", async () => {
      const f = await forecast([spent(100), spent(5000, { currency: "INR" })]);
      expect(f.alerts).toEqual([]);
      expect(f.estimatedFinalCost).toBe(100);
    });

    it("leaves out the hotel and what was paid before the trip", async () => {
      const f = await forecast([
        spent(400, { category: "Accommodation" }),
        spent(300, { category: "Transport", date: from(-30) }),
        spent(60),
      ]);
      expect(f.burnRate).toBe(1);
      expect(f.pivots).toEqual([]);
    });

    it("still says when daily spending is too fast", async () => {
      const f = await forecast([spent(400)]);
      expect(f.burnRate).toBe(2);
      expect(f.alerts[0]).toBe("You are spending 100% faster than planned.");
    });

    it("counts a price per person for everyone", async () => {
      const f = await forecast([], {
        itinerary: [{ activities: [{ type: "museum", entryFee: 20 }] }],
      });
      expect(f.estimatedFinalCost).toBe(40);
    });
  });
});
