// A draft for a trip through several cities: one draft per city, joined.

import type { DraftStage } from "@shared/draftStages";
import { short, type Place } from "@shared/places";
import {
  applyCosts,
  checkBudget,
  roundBudget,
  suggestedBudget,
  type BudgetCheck,
  type CostBreakdown,
  type CostInputs,
  type Fares,
  type PlanCost,
} from "@shared/tripCost";
import type { AiUtilitiesService } from "../AiUtilitiesService";
import { getCostInputs } from "./transitEstimate";
import { hearStages } from "./draftStages";

type Request = Parameters<AiUtilitiesService["planTrip"]>[0];

const ORDER: DraftStage[] = ["costs", "research", "draft", "check", "places"];

/** Each city says every step; people hear it once, when the first one gets there. */
export function onceEach(tell: (stage: DraftStage) => void) {
  let at = -1;
  return (stage: DraftStage) => {
    const next = ORDER.indexOf(stage);
    if (next <= at) return;
    at = next;
    tell(stage);
  };
}

/** Out to the first city and home from the last: half of each round trip. */
const thereAndBack = (first: Fares, last: Fares): Fares => {
  const half = (which: "usual" | "cheapest") => ({
    mode: first[which].mode,
    total: Math.round((first[which].total + last[which].total) / 2),
  });
  return { usual: half("usual"), cheapest: half("cheapest") };
};

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

export async function planPlaces(
  ai: Pick<AiUtilitiesService, "planTrip">,
  request: Request,
  places: Place[],
  signal: AbortSignal | undefined,
  tell: (stage: DraftStage) => void = () => {},
): Promise<any> {
  const days = sum(places.map((p) => p.days));
  const people = request.persons;
  const currency = (request.currency || "INR").toUpperCase();
  const known = sum(places.map((p) => p.fare ?? 0));
  const ends = [0, places.length - 1];

  const found = await Promise.all(
    places.map((p, i) =>
      getCostInputs({
        origin: ends.includes(i) ? request.origin : undefined,
        destination: p.name,
        days: p.days,
        people,
        currency,
        mode: request.travelMedium,
      }).catch(() => null),
    ),
  );
  const [first, last] = ends.map((i) => found[i]?.fares);
  const way = first && last ? thereAndBack(first, last) : null;
  // Prices for every city, or no total at all: a part of one would read as the whole.
  const inputs = found.every(Boolean)
    ? found.map((c, i): CostInputs => ({
        ...c!,
        fares: null,
        nights: i === places.length - 1 ? undefined : places[i].days,
      }))
    : null;
  const fx = inputs?.[0].fx ?? 1;
  const wayCost = (total = 0) => Math.round(total * fx * 1.1); // with its share of the buffer

  const asked = request.budget && request.budget > 0 ? request.budget : undefined;
  let check: BudgetCheck | null = null;
  if (inputs) {
    const each = inputs.map((c) => checkBudget(c));
    const lowestTotal =
      sum(each.map((c) => c.lowestTotal)) + wayCost(way?.cheapest.total) + Math.round(known);
    const budget =
      asked ??
      roundBudget(sum(inputs.map(suggestedBudget)) + wayCost(way?.usual.total) + Math.round(known));
    check = {
      budget,
      suggested: !asked,
      fits: budget >= lowestTotal,
      lowestTotal,
      maxDays: 0, // which city would lose the days isn't ours to choose
      limits: each[0].limits,
    };
    if (!check.fits && !request.anyway) return { error: "budget_too_low", currency, ...check };
  }

  // What's left for being there, by the number of days in each city.
  const spare = check && Math.max(0, check.budget - known - wayCost(way?.usual.total));
  const share = (p: Place) => (spare === null ? undefined : Math.floor((spare * p.days) / days));
  const steps = onceEach(tell);
  const drafts = await Promise.allSettled(
    places.map((p, i) => {
      const from = i ? short(places[i - 1].name) : "";
      const note = [
        from && `They arrive from ${from} on day 1, so start after midday and keep it light.`,
        i < places.length - 1 && `They travel on to ${short(places[i + 1].name)} afterwards.`,
        `Stay in ${short(p.name)}: no day trips to ${places
          .filter((q) => q.name !== p.name)
          .map((q) => short(q.name))
          .join(" or ")}.`,
        request.preferences,
      ]
        .filter(Boolean)
        .join(" ");
      return hearStages(steps, () =>
        ai.planTrip(
          {
            ...request,
            origin: i ? undefined : request.origin,
            destination: p.name,
            days: p.days,
            budget: share(p) || undefined,
            preferences: note,
            // The whole trip was checked above. One city's share mustn't stop it.
            anyway: true,
          },
          signal,
        ),
      );
    }),
  );
  signal?.throwIfAborted();

  const plans = drafts.map((d) => (d.status === "fulfilled" ? (d.value as any) : null));
  const good = plans.map((p) => (Array.isArray(p?.itinerary) && p.itinerary.length ? p : null));
  if (!good.some(Boolean)) {
    const said = plans.find((p) => p?.error);
    if (said) return said.error === "no_places" ? { ...said, destination: places[0].name } : said;
    throw (drafts.find((d) => d.status === "rejected") as PromiseRejectedResult).reason;
  }

  // One city's draft may be shared with someone else's request, so work on a copy.
  const cities = places.map((p, i) => {
    const plan = good[i] ? structuredClone(good[i]) : {};
    const itinerary = Array.from(
      { length: p.days },
      (_, n) => plan.itinerary?.[n] ?? { activities: [] },
    );
    return applyCosts(
      { ...plan, itinerary },
      inputs && { ...inputs[i], budget: share(p) || undefined },
    ) as any;
  });

  const list = (key: string, most: number) =>
    [...new Set(cities.flatMap((c) => c[key] ?? []))].slice(0, most);
  const said = (key: string) =>
    cities
      .map(
        (c, i) => c.travelLogistics?.[key] && `${short(places[i].name)}: ${c.travelLogistics[key]}`,
      )
      .filter(Boolean)
      .join("\n") || undefined;
  const plan: any = {
    destination: places[0].name,
    places,
    days,
    persons: people,
    currency,
    planner: good.every((p) => p?.planner === "main") ? "main" : "mixed",
    fewPlaces: cities.some((c) => c.fewPlaces) || undefined,
    /** Cities whose draft didn't come through. Their days are there, and empty. */
    undrafted: places.filter((_, i) => !good[i]).map((p) => short(p.name)),
    itinerary: cities
      .flatMap((c) => c.itinerary)
      .map((day: any, i: number) => ({ ...day, day: i + 1, dayIndex: i })),
    travelLogistics: {
      toDestination: cities[0].travelLogistics?.toDestination,
      gettingAround: said("gettingAround"),
    },
    accommodationSuggestions: cities.flatMap((c, i) =>
      (c.accommodationSuggestions ?? []).map((s: any) => ({
        ...s,
        area: [s.area, short(places[i].name)].filter(Boolean).join(", "),
      })),
    ),
    packingList: list("packingList", 20),
    safetyTips: list("safetyTips", 8),
    notes: list("notes", 5).join(" "),
    totalEstimatedCost: 0,
  };
  if (check && cities.every((c) => c.costBreakdown && c.cost)) {
    const total = (key: keyof CostBreakdown) =>
      sum(cities.map((c) => Number(c.costBreakdown[key]) || 0));
    const parts = {
      accommodation: total("accommodation"),
      food: total("food"),
      transport: total("transport"),
      activities: total("activities"),
    };
    const { budget } = check;
    // The cheaper way there only when the usual one doesn't fit.
    const withWay = (t: number) => Math.round((sum(Object.values(parts)) + t * fx) * 1.1) + known;
    const fare = way && (withWay(way.usual.total) <= budget ? way.usual : way.cheapest);
    const gettingThere = Math.round((fare?.total ?? 0) * fx);
    const before = sum(Object.values(parts)) + gettingThere;
    const misc = Math.round(before * 0.1);
    plan.costBreakdown = { ...parts, gettingThere, misc, total: before + misc };
    plan.totalEstimatedCost = before + misc + known;
    plan.cost = {
      budget,
      budgetSuggested: check.suggested,
      fits: plan.totalEstimatedCost <= budget,
      lowestTotal: check.lowestTotal,
      nights: days - 1,
      rooms: cities[0].cost.rooms,
      perRoomNight: Math.max(...cities.map((c) => c.cost.perRoomNight)),
      perMeal: Math.max(...cities.map((c) => c.cost.perMeal)),
      gettingThereBy: fare ? (fare.total > 0 ? fare.mode : "") : null,
      fares: known,
      swaps: [...new Set<string>(cities.flatMap((c) => c.cost.swaps))],
    } satisfies PlanCost;
  }
  return plan;
}
