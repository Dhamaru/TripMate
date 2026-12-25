/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { MultiAgentOrchestrator } from "../../server/services/MultiAgentOrchestrator";
import { getCostInputs } from "../../server/services/transitEstimate";
import { CITY_PRICES } from "@shared/cityRates";
import {
  applyCosts,
  checkBudget,
  nightsFor,
  ratesFor,
  roomsFor,
  suggestedBudget,
  type CostInputs,
} from "@shared/tripCost";

const PLACES: Record<string, [string, string, string]> = {
  Vadodara: ["22.3072", "73.1812", "Vadodara, Gujarat, India"],
  Hampi: ["15.335", "76.46", "Hampi, Karnataka, India"],
  Osaka: ["34.69", "135.5", "Osaka, Japan"],
  Surat: ["21.17", "72.83", "Surat, Gujarat, India"],
};

const base: CostInputs = {
  destination: "Vadodara",
  days: 7,
  people: 1,
  currency: "INR",
  fx: 1,
  fares: null,
};
const sum = (b: any) =>
  b.accommodation + b.food + b.transport + b.gettingThere + b.activities + b.misc;

/** What the model sends back: its own prices, some of them silly. */
const draft = (days: number, entryFee = 0) => ({
  itinerary: Array.from({ length: days }, (_, i) => ({
    day: i + 1,
    activities: [
      { time: "09:00 AM", title: `Free sight ${i} Alpha${i}`, address: "A", type: "temple" },
      {
        time: "11:00 AM",
        title: `Paid sight ${i} Beta${i}`,
        address: "B",
        type: "museum",
        entryFee,
      },
      {
        time: "01:00 PM",
        title: `Kitchen ${i} Gamma${i}`,
        address: "C",
        type: "restaurant",
        cost: 5000,
      },
    ],
  })),
  accommodationSuggestions: [
    { name: "Dear Hotel", priceRange: "9,000-12,000" },
    { name: "Plain Lodge", priceRange: "900-1,400" },
  ],
  costBreakdown: { accommodation: 1, food: 2, transport: 3, activities: 4, misc: 5, total: 15 },
});

describe("trip cost", () => {
  it("has rising, sourced prices for about 30 cities", () => {
    expect(Object.keys(CITY_PRICES).length).toBeGreaterThanOrEqual(30);
    for (const city of [...Object.keys(CITY_PRICES), "somewhere else"]) {
      const { room, food, transport } = ratesFor(city);
      for (const [low, mid, high] of [room, food, transport]) {
        expect(low, city).toBeGreaterThan(0);
        expect(mid, city).toBeGreaterThanOrEqual(low);
        expect(high, city).toBeGreaterThanOrEqual(mid);
      }
    }
    expect(ratesFor("Baroda").room).toEqual(ratesFor("Vadodara, India").room);
    expect(ratesFor("toString").listed).toBe(false);
  });

  it("counts nights and rooms", () => {
    expect([1, 2, 7].map(nightsFor)).toEqual([0, 1, 6]);
    expect([1, 2, 3, 4, 5].map(roomsFor)).toEqual([1, 1, 2, 2, 3]);
  });

  it("fits Vadodara, 7 days, 1 person into 20,000", () => {
    const plan = applyCosts(draft(7, 50), { ...base, budget: 20000 }) as any;
    expect(plan.cost.fits).toBe(true);
    expect(plan.costBreakdown.total).toBeLessThanOrEqual(20000);
    expect(plan.costBreakdown.accommodation).toBe(6 * plan.cost.perRoomNight);
    expect(plan.costBreakdown.activities).toBe(350);
    expect(plan.costBreakdown.misc).toBe(
      Math.round((plan.costBreakdown.total - plan.costBreakdown.misc) * 0.1),
    );
    expect(sum(plan.costBreakdown)).toBe(plan.costBreakdown.total);
    expect(plan.accommodationSuggestions.map((s: any) => s.name)).toEqual(["Plain Lodge"]);
    const meals = plan.itinerary.flatMap((d: any) =>
      d.activities.filter((a: any) => a.type === "restaurant"),
    );
    expect(meals.every((m: any) => m.cost === plan.cost.perMeal && m.entryFee === 0)).toBe(true);
  });

  it("says a low budget can't work and what would", () => {
    const check = checkBudget({ ...base, budget: 6000 });
    expect(check.fits).toBe(false);
    expect(check.budget).toBe(6000);
    expect(checkBudget({ ...base, budget: check.lowestTotal }).fits).toBe(true);
    expect(checkBudget({ ...base, budget: check.lowestTotal - 1 }).fits).toBe(false);
    expect(checkBudget({ ...base, days: check.maxDays, budget: 6000 }).fits).toBe(true);
    expect(checkBudget({ ...base, days: check.maxDays + 1, budget: 6000 }).fits).toBe(false);
    expect(checkBudget({ ...base, budget: 1 }).maxDays).toBe(0);
  });

  it("suggests a budget its own plan stays inside", () => {
    const plan = applyCosts(draft(7), base) as any;
    expect(plan.cost.budgetSuggested).toBe(true);
    expect(plan.cost.budget).toBe(suggestedBudget(base));
    expect(plan.costBreakdown.total).toBeLessThanOrEqual(plan.cost.budget);
  });

  it("gives 3 people two rooms and three of everything else", () => {
    const one = applyCosts(draft(4, 100), { ...base, days: 4, budget: 1e6 }) as any;
    const three = applyCosts(draft(4, 100), { ...base, days: 4, people: 3, budget: 1e6 }) as any;
    expect(three.cost.rooms).toBe(2);
    expect(three.costBreakdown.accommodation).toBe(2 * one.costBreakdown.accommodation);
    expect(three.costBreakdown.food).toBe(3 * one.costBreakdown.food);
    expect(three.costBreakdown.activities).toBe(1200);
  });

  it("swaps in cheaper choices, then leaves out dear stops, and never touches the budget", () => {
    const budget = checkBudget(base).lowestTotal + 600;
    const plan = applyCosts(draft(7, 400), { ...base, budget }) as any;
    expect(plan.cost.budget).toBe(budget);
    expect(plan.cost.fits).toBe(true);
    expect(plan.costBreakdown.total).toBeLessThanOrEqual(budget);
    expect(plan.cost.swaps.some((s: string) => s.startsWith("leaving out"))).toBe(true);
    expect(plan.itinerary.every((d: any) => d.activities.length >= 2)).toBe(true);
    const kept = plan.itinerary.flatMap((d: any) => d.activities).filter((a: any) => a.entryFee);
    expect(kept.every((a: any) => a.entryFee === 400)).toBe(true); // never scaled down
  });

  it("owns up when it can't get under the budget", () => {
    const plan: any = {
      itinerary: [{ activities: [{ title: "Only sight", type: "park", entryFee: 9000 }] }],
    };
    applyCosts(plan, { ...base, days: 1, budget: 2000 });
    expect(plan.cost.fits).toBe(false);
    expect(plan.costBreakdown.total).toBeGreaterThan(9000);
  });

  it("goes by train when a flight doesn't fit", () => {
    const fares = {
      usual: { mode: "flight", total: 14000 },
      cheapest: { mode: "train", total: 4000 },
    };
    const plan = applyCosts(draft(7), { ...base, fares, budget: 25000 }) as any;
    expect(plan.cost.gettingThereBy).toBe("train");
    expect(plan.costBreakdown.gettingThere).toBe(4000);
    expect(plan.cost.swaps).toContain("going by train instead of flight");
  });
});

describe("planners", () => {
  let drafts: number;
  let reply: (n: number) => any;
  const service = () => new AiUtilitiesService() as any;
  const ask = {
    destination: "Vadodara",
    days: 7,
    persons: 1,
    currency: "INR",
    typeOfTrip: "mixed",
    travelMedium: "road",
  };
  const prompts: string[] = [];

  beforeEach(() => {
    drafts = 0;
    prompts.length = 0;
    reply = () => draft(7, 50);
    (AiUtilitiesService as any).cache.clear();
    server.use(
      http.get("https://nominatim.openstreetmap.org/search", ({ request }) => {
        const hit = PLACES[new URL(request.url).searchParams.get("q") || ""];
        return HttpResponse.json(hit ? [{ lat: hit[0], lon: hit[1], display_name: hit[2] }] : []);
      }),
      http.get("https://photon.komoot.io/api/", () => HttpResponse.json({ features: [] })),
    );
    const proto = AiUtilitiesService.prototype as any;
    vi.spyOn(proto, "getRealPlacesFromGemini").mockResolvedValue([]);
    vi.spyOn(proto, "searchPlaces").mockResolvedValue([]);
    vi.spyOn(proto, "getPointsOfInterest").mockResolvedValue([]);
    vi.spyOn(proto, "resolveCoordinates").mockResolvedValue(null);
    vi.spyOn(proto, "generateWithGemini").mockImplementation(async (prompt: any) => {
      prompts.push(prompt);
      return JSON.stringify(reply(++drafts));
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("main planner: calculated costs, limits in the prompt, no confidence score", async () => {
    const plan = await service().planTrip({ ...ask, budget: 20000 });
    expect(plan.planner).toBe("main");
    expect(plan.costBreakdown.total).toBeLessThanOrEqual(20000);
    expect(sum(plan.costBreakdown)).toBe(plan.costBreakdown.total);
    const { limits } = checkBudget({ ...base, budget: 20000 });
    expect(prompts[0]).toContain(`at most ${limits.perRoomNight} per room per night`);
    expect(prompts[0]).toContain(`at most ${limits.perMeal} per person per meal`);
    expect(JSON.stringify(plan)).not.toContain("confidence");
  }, 20000);

  it("costs the same plan the same way every time", async () => {
    const totals = [];
    for (let i = 0; i < 2; i++) {
      totals.push((await service().planTrip({ ...ask, budget: 20000, fresh: true })).costBreakdown);
    }
    expect(totals[0]).toEqual(totals[1]);
  }, 20000);

  it("backup planner uses the same calculation", async () => {
    reply = () => {
      throw new Error("model down");
    };
    vi.spyOn(AiUtilitiesService.prototype as any, "searchPlaces").mockResolvedValue([
      { name: "Sayaji Baug", types: ["park"], formatted_address: "Vadodara" },
    ]);
    const plan = await service().planTrip({ ...ask, budget: 20000 });
    expect(plan.planner).toBe("backup");
    const inBrowser = applyCosts({ itinerary: [] } as any, { ...base, budget: 20000 });
    expect(plan.costBreakdown).toEqual(inBrowser.costBreakdown);
  }, 20000);

  it("doesn't draft at all when the budget can't work", async () => {
    const plan = await service().planTrip({ ...ask, budget: 6000 });
    expect(plan).toMatchObject({ error: "budget_too_low", budget: 6000, fits: false });
    expect(plan.maxDays).toBeGreaterThan(0);
    expect(drafts).toBe(0);
  });

  it("never reuses a plan cached before this, and 'fresh' skips the cache", async () => {
    (AiUtilitiesService as any).cache.set("planTrip:x:Vadodara:7:1:20000:INR:mixed:road:fresh", {
      data: { old: true },
      expiresAt: Date.now() + 1e6,
    });
    const s = service();
    expect((await s.planTrip({ ...ask, budget: 20000 })).old).toBeUndefined();
    await s.planTrip({ ...ask, budget: 20000 });
    expect(drafts).toBe(1);
    await s.planTrip({ ...ask, budget: 20000, fresh: true });
    expect(drafts).toBe(2);
    await s.planTrip({ ...ask, budget: 20000, dietaryPreferences: ["vegetarian"] });
    expect(drafts).toBe(3);
  }, 20000);

  it("keeps the budget the same on the last try", async () => {
    // Every draft has clashing times, so the checker sends it back each time.
    reply = () => {
      const d = draft(1);
      d.itinerary[0].activities[1].time = "09:00 AM";
      return d;
    };
    const o = new MultiAgentOrchestrator({
      openai: null,
      geminiHelper: service().generateWithGemini,
    });
    await o.executeReasoningLoop({
      goal: "x",
      constraints: { destination: "Vadodara", days: 1, persons: 1, budget: 4000, currency: "INR" },
    });
    const budgets = prompts.flatMap((p) => p.match(/- Budget: .*/g) || []);
    expect(budgets).toEqual(Array(3).fill("- Budget: 4000 INR"));
  }, 20000);

  it("knows which places it has prices for", async () => {
    const q = { days: 3, people: 2 };
    expect(await getCostInputs({ ...q, destination: "Osaka" })).toBeNull();
    const hampi = await getCostInputs({ ...q, destination: "Hampi", origin: "Surat" });
    expect(ratesFor("Hampi").listed).toBe(false);
    expect(hampi!.fares!.usual.total).toBeGreaterThan(0);
    expect((await getCostInputs({ ...q, destination: "Vadodara" }))!.fares).toBeNull();
  }, 20000);

  it("gives no total for a place without checked prices", async () => {
    const plan = await service().planTrip({ ...ask, destination: "Osaka", budget: 20000 });
    expect(plan.itinerary).toHaveLength(7);
    expect(plan.costBreakdown).toBeUndefined();
    expect(plan.cost).toBeUndefined();
  }, 20000);
});
