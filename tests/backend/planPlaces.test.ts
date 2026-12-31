/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { onceEach, planPlaces } from "../../server/services/planPlaces";
import { tellStage } from "../../server/services/draftStages";
import { isValidPlanLike } from "../../client/src/lib/planParser";

// Listed Indian cities and rupees: priced from our own tables, nothing is looked up.
const places = [
  { id: "j", name: "Jaipur", days: 2 },
  { id: "a", name: "Agra", days: 1, fare: 900 },
  { id: "d", name: "Delhi", days: 2 },
];
const request = {
  origin: "Mumbai",
  destination: "Jaipur",
  days: 5,
  persons: 2,
  budget: 90000,
  currency: "INR",
  typeOfTrip: "mixed",
  travelMedium: "road",
  preferences: "No stairs",
};
const planner = (fail: Record<string, any> = {}) => {
  const planTrip = vi.fn(async (r: any) => {
    if (fail[r.destination] instanceof Error) throw fail[r.destination];
    if (fail[r.destination]) return fail[r.destination];
    tellStage("research");
    tellStage("draft");
    return {
      planner: "main",
      destination: r.destination,
      days: r.days,
      itinerary: Array.from({ length: r.days }, (_, i) => ({
        day: i + 1,
        activities: [{ time: "10:00", title: `${r.destination} ${i + 1}`, type: "museum" }],
      })),
      packingList: ["Hat", `Map of ${r.destination}`],
      safetyTips: ["Drink water"],
      travelLogistics: { gettingAround: "Walk" },
    };
  });
  return { planTrip } as any;
};

describe("a draft through several cities", () => {
  it("drafts each city once, in its own days, and joins them in order", async () => {
    const ai = planner();
    const plan = await planPlaces(ai, request, places, undefined);
    expect(ai.planTrip.mock.calls.map(([r]: any) => [r.destination, r.days, r.origin])).toEqual([
      ["Jaipur", 2, "Mumbai"],
      ["Agra", 1, undefined],
      ["Delhi", 2, undefined],
    ]);
    expect(plan.itinerary.map((d: any) => [d.day, d.activities[0].title])).toEqual([
      [1, "Jaipur 1"],
      [2, "Jaipur 2"],
      [3, "Agra 1"],
      [4, "Delhi 1"],
      [5, "Delhi 2"],
    ]);
    expect(plan).toMatchObject({ destination: "Jaipur", days: 5, planner: "main", undrafted: [] });
    expect(plan.packingList).toEqual(["Hat", "Map of Jaipur", "Map of Agra", "Map of Delhi"]);
    const agra = ai.planTrip.mock.calls[1][0].preferences;
    expect(agra).toContain("arrive from Jaipur");
    expect(agra).toContain("No stairs");
  });

  it("counts a night for every day but the last, and known fares, within one budget", async () => {
    const plan = await planPlaces(planner(), request, places, undefined);
    expect(plan.cost).toMatchObject({ budget: 90000, nights: 4, fares: 900, fits: true });
    const b = plan.costBreakdown;
    const parts = b.accommodation + b.food + b.transport + b.gettingThere + b.activities;
    expect(b.total).toBe(parts + b.misc);
    expect(b.gettingThere).toBeGreaterThan(0);
    expect(plan.totalEstimatedCost).toBe(b.total + 900);
    expect(plan.totalEstimatedCost).toBeLessThanOrEqual(90000);
  });

  it("checks the budget once, for the whole trip, before asking for any draft", async () => {
    const ai = planner();
    const r = await planPlaces(ai, { ...request, budget: 2000 }, places, undefined);
    expect(r).toMatchObject({ error: "budget_too_low", budget: 2000, fits: false, maxDays: 0 });
    expect(ai.planTrip).not.toHaveBeenCalled();
    const anyway = await planPlaces(
      ai,
      { ...request, budget: 2000, anyway: true },
      places,
      undefined,
    );
    expect(anyway.itinerary).toHaveLength(5);
    expect(anyway.cost.fits).toBe(false);
  });

  it("keeps the days of a city that failed, empty, and says which", async () => {
    const plan = await planPlaces(planner({ Agra: new Error("down") }), request, places, undefined);
    expect(plan.undrafted).toEqual(["Agra"]);
    expect(plan.planner).toBe("mixed");
    expect(plan.itinerary[2]).toMatchObject({ day: 3, activities: [] });
    expect(isValidPlanLike(plan)).toBe(true);
  });

  it("says so when nowhere could be drafted", async () => {
    const none = { error: "no_places", destination: "x" };
    expect(
      await planPlaces(
        planner({ Jaipur: none, Agra: none, Delhi: none }),
        request,
        places,
        undefined,
      ),
    ).toMatchObject({ error: "no_places" });
    const down = new Error("down");
    await expect(
      planPlaces(planner({ Jaipur: down, Agra: down, Delhi: down }), request, places, undefined),
    ).rejects.toThrow("down");
  });

  it("gives no total when one city has no prices", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json([])),
    );
    const plan = await planPlaces(
      planner(),
      request,
      [places[0], { id: "x", name: "Lisbon, Portugal", days: 1 }],
      undefined,
    );
    vi.unstubAllGlobals();
    expect(plan.cost).toBeUndefined();
    expect(plan.costBreakdown).toBeUndefined();
  }, 20_000);

  it("says each step once, whichever city gets there first", async () => {
    const heard: string[] = [];
    await planPlaces(planner(), request, places, undefined, (s) => heard.push(s));
    expect(heard).toEqual(["research", "draft"]);
    const tell = onceEach((s) => heard.push(s));
    tell("places");
    tell("draft");
    expect(heard).toEqual(["research", "draft", "places"]);
  });
});
