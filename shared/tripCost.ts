// One calculation for what a trip costs, used by the main planner, the backup
// planner and the one that runs in the browser. Works in rupees; `fx` converts
// the answer into the trip's currency.

import { CITY_ALIASES, CITY_PRICES, ROOM_PRICES_CHECKED, type CityPrices } from "./cityRates";

/** Budget, mid-range, premium. */
type Level = 0 | 1 | 2;
/** The cheapest room we found, then the same three. */
type RoomLevel = 0 | 1 | 2 | 3;

export interface DayRates {
  /** One room, one night. */
  room: [number, number, number, number];
  /** False when we have no cheapest price here, so the lowest total is approximate. */
  cheapestFound: boolean;
  /** One person, one day, three meals. */
  food: [number, number, number];
  /** One person, one day of getting around. */
  transport: [number, number, number];
  /** False when the place isn't in the table and typical Indian prices are used. */
  listed: boolean;
  /** When the room prices were read. */
  checked: string;
  /** When the food and local transport prices were updated, the oldest for typical ones. */
  foodChecked: string;
  /** False when the food and local transport prices are typical ones. */
  foodListed: boolean;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

type PriceField = "cheapMeal" | "meal" | "dinnerForTwo" | "ticket" | "taxiStart" | "taxiKm";
const cities = Object.values(CITY_PRICES);
const typical = (field: PriceField) =>
  median(cities.map((c) => c[field]).filter((v): v is number => v !== undefined));

/** For anywhere in India that isn't in the table: the median city. */
const TYPICAL_CITY: Required<
  Omit<CityPrices, "cheapestRoom" | "hotelsPage" | "costPage" | "costDate">
> = {
  room: [0, 1, 2].map((i) => median(cities.map((c) => c.room[i]))) as [number, number, number],
  cheapMeal: typical("cheapMeal"),
  meal: typical("meal"),
  dinnerForTwo: typical("dinnerForTwo"),
  ticket: typical("ticket"),
  taxiStart: typical("taxiStart"),
  taxiKm: typical("taxiKm"),
};

const oldestCostDate = cities.flatMap((c) => c.costDate ?? []).sort()[0];

const to10 = (n: number) => Math.round(n / 10) * 10;

/** Every country's English name but India's, for telling Hyderabad in Pakistan apart. */
let elsewhere: Set<string> | undefined;
function isAbroad(destination: string): boolean {
  const last = destination.split(",").slice(1).pop()?.trim().toLowerCase();
  if (!last) return false;
  if (!elsewhere) {
    const names = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    const all = letters.flatMap((a) => letters.map((b) => (a + b === "IN" ? "" : names.of(a + b))));
    elsewhere = new Set([...all.map((n) => (n || "").toLowerCase()), "usa", "uk", "uae"]);
    elsewhere.delete("");
    elsewhere.delete("india");
  }
  return elsewhere.has(last);
}

function listedCity(destination: string): CityPrices | undefined {
  if (isAbroad(destination)) return undefined;
  const name = destination.split(",")[0].trim().toLowerCase();
  const key = Object.hasOwn(CITY_ALIASES, name) ? CITY_ALIASES[name] : name;
  return Object.hasOwn(CITY_PRICES, key) ? CITY_PRICES[key] : undefined;
}

export const isListedCity = (destination: string) => !!listedCity(destination);

export function ratesFor(destination: string): DayRates {
  const city = listedCity(destination);
  const p = { ...TYPICAL_CITY, ...city };
  // Taxi fares are counted per person, so groups who share one will pay less.
  const ride = (km: number) => p.taxiStart + p.taxiKm * km;
  return {
    room: [city?.cheapestRoom ?? p.room[0], ...p.room].map(to10) as DayRates["room"],
    cheapestFound: !!city?.cheapestRoom,
    food: [
      to10(2 * p.cheapMeal + p.meal),
      to10(2 * p.meal + p.dinnerForTwo / 2),
      to10(p.meal + p.dinnerForTwo),
    ],
    transport: [to10(4 * p.ticket), to10(2 * p.ticket + 2 * ride(4)), to10(4 * ride(5))],
    listed: !!city,
    checked: ROOM_PRICES_CHECKED,
    foodChecked: city?.costDate ?? oldestCostDate,
    foodListed: !!city?.costDate,
  };
}

/** Return fares for the whole group, in rupees: the usual way, and the cheapest. */
export interface Fares {
  usual: { mode: string; total: number };
  cheapest: { mode: string; total: number };
}

export interface CostInputs {
  destination: string;
  days: number;
  people: number;
  /** In the trip's currency. Undefined = work one out. */
  budget?: number;
  currency: string;
  /** Trip currency per rupee. */
  fx: number;
  /** Null when there's no start city, or it couldn't be found on the map. */
  fares: Fares | null;
}

interface Choice {
  room: RoomLevel;
  food: Level;
  transport: Level;
  cheapFare: boolean;
}

/** Costs in the trip's currency. Keys match the saved trip's costBreakdown. */
export interface CostBreakdown {
  accommodation: number;
  food: number;
  transport: number;
  gettingThere: number;
  activities: number;
  /** The 10% buffer. */
  misc: number;
  total: number;
}

export const nightsFor = (days: number) => Math.max(0, days - 1);
export const roomsFor = (people: number) => Math.ceil(Math.max(1, people) / 2);

const CHEAPEST: Choice = { room: 0, food: 0, transport: 0, cheapFare: true };
const COMFORTABLE: Choice = { room: 2, food: 1, transport: 1, cheapFare: false };

function cost(c: CostInputs, choice: Choice, entryFees = 0): CostBreakdown {
  const r = ratesFor(c.destination);
  const money = (inr: number) => Math.round(inr * c.fx);
  const parts = {
    accommodation: money(r.room[choice.room] * nightsFor(c.days) * roomsFor(c.people)),
    food: money(r.food[choice.food] * c.people * c.days),
    transport: money(r.transport[choice.transport] * c.people * c.days),
    gettingThere: money(
      c.fares ? (choice.cheapFare ? c.fares.cheapest.total : c.fares.usual.total) : 0,
    ),
    activities: Math.round(entryFees),
  };
  const sum = Object.values(parts).reduce((a, b) => a + b, 0);
  const misc = Math.round(sum * 0.1);
  return { ...parts, misc, total: sum + misc };
}

// From most to least comfortable. Below mid-range each step gives up local
// transport first, then food, then the room (the single cheapest one we found only
// when nothing else fits), and tries the cheaper way of getting
// there before giving up anything else. Nobody is sent by bus to pay for a
// premium room, so the dearer steps keep the usual fare.
const CHOICES: Choice[] = (
  [
    [3, 2, 2],
    [3, 2, 1],
    [3, 1, 1],
    [2, 1, 1],
    [2, 1, 0],
    [2, 0, 0],
    [1, 1, 1],
    [1, 1, 0],
    [1, 0, 0],
    [0, 0, 0],
  ] as [RoomLevel, Level, Level][]
).flatMap(([room, food, transport]) =>
  (room === 3 ? [false] : [false, true]).map((cheapFare) => ({ room, food, transport, cheapFare })),
);

/** The most comfortable choice that fits, or null when even the cheapest doesn't. */
const bestFit = (c: CostInputs, budget: number, entryFees: number): Choice | null =>
  CHOICES.find((x) => cost(c, x, entryFees).total <= budget) ?? null;

const roundUp = (n: number, step: number) => Math.ceil(n / step) * step;
/** A round number just above `n`: 18,240 -> 18,500 and 214 -> 220. */
export const roundBudget = (n: number) => roundUp(n, n >= 5000 ? 500 : n >= 500 ? 50 : 10);

/** Set aside for tickets, per person per day, in rupees. An allowance, not a price. */
const TICKET_ALLOWANCE = 100;

/** Mid-range costs and some tickets, rounded up: what we suggest when the budget is blank. */
export const suggestedBudget = (c: CostInputs) =>
  roundBudget(cost(c, COMFORTABLE, TICKET_ALLOWANCE * c.people * c.days * c.fx).total);

export interface BudgetCheck {
  budget: number;
  suggested: boolean;
  fits: boolean;
  /** The lowest this trip can realistically cost, buffer included. */
  lowestTotal: number;
  /** The longest trip that fits, 0 when no length does. Only set when it doesn't fit. */
  maxDays: number;
  /** Most to spend, for the planner to keep to. */
  limits: { perRoomNight: number; perMeal: number; entryFeesPerPerson: number };
}

/** Before drafting: does it fit, and what may each night and meal cost? */
export function checkBudget(c: CostInputs): BudgetCheck {
  const suggested = !c.budget;
  const budget = c.budget || suggestedBudget(c);
  const choice = bestFit(c, budget, 0);
  const lowestTotal = cost(c, CHEAPEST).total;
  let maxDays = 0;
  if (!choice) {
    for (let days = c.days - 1; days >= 1 && !maxDays; days--) {
      if (cost({ ...c, days }, CHEAPEST).total <= budget) maxDays = days;
    }
  }
  const used = choice ?? CHEAPEST;
  const r = ratesFor(c.destination);
  const left = budget / 1.1 - cost(c, used).total / 1.1;
  return {
    budget,
    suggested,
    fits: !!choice,
    lowestTotal,
    maxDays,
    limits: {
      perRoomNight: Math.round(r.room[used.room] * c.fx),
      perMeal: Math.round((r.food[used.food] / 3) * c.fx),
      entryFeesPerPerson: Math.max(0, Math.floor(left / c.people)),
    },
  };
}

export interface PlanCost {
  budget: number;
  budgetSuggested: boolean;
  fits: boolean;
  lowestTotal: number;
  nights: number;
  rooms: number;
  perRoomNight: number;
  perMeal: number;
  /** Null: not in the total. Empty: already there, so it costs nothing. */
  gettingThereBy: string | null;
  /** What was made cheaper to stay within the budget, in plain words. */
  swaps: string[];
}

interface Stop {
  type?: string;
  title?: string;
  placeName?: string;
  /** One meal, for one person. */
  cost?: number;
  /** One ticket, for one person. */
  entryFee?: number;
  routeFromPrevious?: unknown;
}
/** The parts of a drafted plan this reads or fills in. */
export interface CostedPlan {
  itinerary?: { activities?: Stop[] }[];
  accommodationSuggestions?: { priceRange?: string }[];
  currency?: string;
  totalEstimatedCost?: number;
  costBreakdown?: unknown;
  cost?: PlanCost;
}

const isFood = (a: Stop) => /^(restaurant|cafe|bar)$/i.test(a.type || "");
const feeOf = (a: Stop) =>
  isFood(a) ? 0 : Math.max(Number(a.entryFee) || 0, Number(a.cost) || 0, 0);

/**
 * After drafting: replace every cost in the plan with the calculated ones and
 * swap in cheaper choices if entry fees took it over. Changes `plan` in place.
 * Never scales a price down and never changes the budget: a plan that still
 * doesn't fit says so in `plan.cost.fits`.
 */
export function applyCosts<T extends CostedPlan>(plan: T, c: CostInputs | null): T {
  if (!plan.itinerary) return plan; // nothing was drafted
  const days = plan.itinerary;
  const activities = days.flatMap((d) => d.activities || []);
  if (!c) {
    // No checked prices for this place: no total beats a made-up one.
    delete plan.costBreakdown;
    delete plan.cost;
    plan.totalEstimatedCost = 0;
    for (const a of activities) {
      a.entryFee = feeOf(a);
      a.cost = 0;
    }
    return plan;
  }

  const check = checkBudget(c);
  const { budget } = check;
  for (const a of activities) {
    a.entryFee = feeOf(a);
    if (!isFood(a)) a.cost = 0;
  }
  const fees = () => activities.reduce((sum, a) => sum + (a.entryFee || 0), 0) * c.people;

  const before = bestFit(c, budget, 0) ?? CHEAPEST;
  const swaps: string[] = [];
  let choice = bestFit(c, budget, fees());
  // Even the cheapest room, food and fares can't cover the entry fees: leave out
  // the dearest paid stop, as long as the day still has something to see. A trip
  // that's over budget even without tickets keeps them: dropping stops won't help.
  while (!choice && bestFit(c, budget, 0)) {
    const paid = days
      .flatMap((d) => (d.activities || []).map((a) => ({ stops: d.activities!, a })))
      .filter(({ stops, a }) => (a.entryFee || 0) > 0 && stops.filter((x) => !isFood(x)).length > 1)
      .sort((x, y) => (y.a.entryFee || 0) - (x.a.entryFee || 0))[0];
    if (!paid) break;
    const at = paid.stops.indexOf(paid.a);
    paid.stops.splice(at, 1);
    // The next stop's leg was measured from the one just taken out.
    if (paid.stops[at]) delete paid.stops[at].routeFromPrevious;
    activities.splice(activities.indexOf(paid.a), 1);
    swaps.push(`leaving out ${paid.a.placeName || paid.a.title} (high entry fee)`);
    choice = bestFit(c, budget, fees());
  }
  const used = choice ?? CHEAPEST;
  if (used.room < before.room) swaps.push("cheaper rooms");
  if (used.food < before.food) swaps.push("cheaper places to eat");
  if (used.transport < before.transport) swaps.push("cheaper local transport");

  const r = ratesFor(c.destination);
  const perRoomNight = Math.round(r.room[used.room] * c.fx);
  const perMeal = Math.round((r.food[used.food] / 3) * c.fx);
  for (const a of activities) {
    if (!isFood(a)) continue;
    const price = Number(a.cost) || 0;
    // Over the limit: show no price rather than a smaller one for the same place.
    a.cost = price > perMeal ? 0 : price > 0 ? price : perMeal;
  }
  if (Array.isArray(plan.accommodationSuggestions)) {
    // Drop places whose cheapest quoted price is over the nightly limit.
    plan.accommodationSuggestions = plan.accommodationSuggestions.filter((s) => {
      const from = Number(
        String(s.priceRange ?? "")
          .replace(/,/g, "")
          .match(/\d+/)?.[0],
      );
      return !from || nightsFor(c.days) === 0 || from <= perRoomNight;
    });
  }

  const fare = c.fares && (used.cheapFare ? c.fares.cheapest : c.fares.usual);
  if (fare && c.fares!.usual.total > fare.total) {
    swaps.push(`going by ${fare.mode} instead of ${c.fares!.usual.mode}`);
  }
  const breakdown = cost(c, used, fees());
  plan.currency = c.currency;
  plan.costBreakdown = breakdown;
  plan.totalEstimatedCost = breakdown.total;
  plan.cost = {
    budget,
    budgetSuggested: check.suggested,
    fits: !!choice,
    lowestTotal: check.lowestTotal,
    nights: nightsFor(c.days),
    rooms: roomsFor(c.people),
    perRoomNight,
    perMeal,
    gettingThereBy: fare ? (fare.total > 0 ? fare.mode : "") : null,
    swaps,
  } satisfies PlanCost;
  return plan;
}

interface SavedTrip {
  currency?: string;
  groupSize?: number | string;
  transitEstimate?: number;
  costBreakdown?: Record<string, unknown>;
  itinerary?: { activities?: Stop[] }[];
}

/**
 * What a saved trip is set to cost, by expense category, counting whichever is
 * more: what was planned, what the stops add up to, or what was paid. A stop's
 * price is for one person, except a stay or a journey, which is for everyone.
 * Null for trips saved before costs were worked out in code.
 */
export function plannedSpending(
  trip: SavedTrip,
  expenses: { category: string; amount: number; currency?: string }[],
) {
  const planned = trip.costBreakdown;
  if (typeof planned?.gettingThere !== "number") return null;
  const n = (key: string) => Number(planned[key]) || 0;
  const paid = (category: string) =>
    expenses
      .filter((e) => e.category === category && (e.currency || trip.currency) === trip.currency)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const people = Number(trip.groupSize) || 1;
  const stops = { Accommodation: 0, Food: 0, Transport: 0, Activities: 0 };
  for (const a of (trip.itinerary || []).flatMap((d) => d.activities || [])) {
    const price = Math.max(0, Number(a.cost) || 0) + Math.max(0, Number(a.entryFee) || 0);
    if (/^(hotel|stay)$/i.test(a.type || "")) stops.Accommodation += price;
    else if (/^(travel|transport|flight|train|bus|car)$/i.test(a.type || ""))
      stops.Transport += price;
    else if (isFood(a)) stops.Food += price * people;
    else stops.Activities += price * people;
  }
  const byCategory: Record<string, number> = {
    Accommodation: Math.max(n("accommodation"), stops.Accommodation, paid("Accommodation")),
    Food: Math.max(n("food"), stops.Food, paid("Food")),
    Transport: Math.max(n("transport"), stops.Transport, paid("Transport")),
    Activities: Math.max(stops.Activities, paid("Activities")),
    Shopping: paid("Shopping"),
    Other: paid("Other"),
  };
  const buffer = n("misc");
  const sum = Object.values(byCategory).reduce((a, b) => a + b, 0);
  return { byCategory, buffer, total: sum + buffer + (Number(trip.transitEstimate) || 0) };
}
