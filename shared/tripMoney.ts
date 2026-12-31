import { isFood, isStay, isTravel, plannedSpending, type PlannedStop } from "./planned";
import { normalizeCurrency } from "./currency";
import { splitByCurrency } from "./expenseTotals";
import { hasCities, legsOf, type PlacesTrip } from "./places";

const num = (v: unknown) => Math.max(0, Number(v) || 0);

/** A saved trip as either side holds it: the browser's copy or the database's. */
export interface MoneyTrip extends Partial<Pick<PlacesTrip, "places">> {
  destination?: string;
  days?: number;
  groupSize?: number | string;
  currency?: string;
  budget?: number;
  totalBudget?: number;
  endDate?: string | Date | null;
  status?: string;
  transitEstimate?: number;
  costBreakdown?: object | null;
  expenses?: { category: string; amount: number; currency?: string }[];
  // Old trips can hold anything here.
  itinerary?: unknown;
}

const priceOf = (a: PlannedStop) => num(a.cost) + num(a.entryFee);

/**
 * What's planned and paid, and what a trip's total still leaves out. `left` is
 * null while hotel or food has no figure: the rest of the budget isn't spare.
 * `rates` turns expenses in another currency into the trip's. A stop's price is for
 * one person, as its form says, except a stay or a journey, which is for everyone.
 */
export function tripMoney(trip: MoneyTrip, rates: Record<string, number> = {}, today = new Date()) {
  const people = Math.max(1, Number(trip.groupSize) || 1);
  const currency = normalizeCurrency(trip.currency);
  const budget = Number(trip.totalBudget || trip.budget || 0);
  const expenses = (trip.expenses ?? []).map((e) => {
    const from = normalizeCurrency(e.currency, currency);
    return from !== currency && rates[from]
      ? { ...e, amount: Number(e.amount) * rates[from], currency }
      : { ...e, currency: from };
  });
  const { inTripCurrency: paid, other } = splitByCurrency(expenses, currency);
  const paidFor = (category: string) =>
    splitByCurrency(
      expenses.filter((e) => e.category === category),
      currency,
    ).inTripCurrency;

  // People's own figures for the whole trip and everyone on it. 0 is an answer.
  const costs = (trip.costBreakdown ?? {}) as Record<string, unknown>;
  const figure = (v: unknown) => (typeof v === "number" && v >= 0 ? v : undefined);
  const own = { hotel: figure(costs.ownHotel), food: figure(costs.ownFood) };

  // A figure of your own stands in for what the stops say about the same thing.
  const covered = (a: PlannedStop) =>
    (own.food !== undefined && isFood(a)) || (own.hotel !== undefined && isStay(a));
  const itinerary = (
    (Array.isArray(trip.itinerary) ? trip.itinerary : []) as { activities?: PlannedStop[] }[]
  ).map((d) => ({
    ...d,
    activities: (d.activities ?? []).filter((a) => !covered(a)),
  }));
  const stops = itinerary.flatMap((d) => d.activities);
  const stopCost = (is: (a: PlannedStop) => boolean) =>
    stops
      .filter(is)
      .reduce((sum, a) => sum + priceOf(a) * (isStay(a) || isTravel(a) ? 1 : people), 0);
  const transit = num(trip.transitEstimate);
  // Fares between cities. A priced journey among that day's stops is the same fare.
  const legs = hasCities(trip) ? legsOf(trip as PlacesTrip) : [];
  const fares = legs.reduce((sum, l) => sum + Math.max(num(l.fare), l.stops), 0);
  const beyondStops = legs.reduce((sum, l) => sum + Math.max(0, num(l.fare) - l.stops), 0);
  // Trips drafted with calculated costs also count the stay, food and so on.
  const planned = plannedSpending(
    {
      ...trip,
      currency,
      itinerary,
      costBreakdown: {
        ...costs,
        accommodation: own.hotel ?? costs.accommodation,
        food: own.food ?? costs.food,
        transport: num(costs.transport) + fares,
      },
    },
    expenses,
  );
  const byCategory: Record<string, number> = planned
    ? planned.byCategory
    : {
        Accommodation: Math.max(own.hotel ?? 0, paidFor("Accommodation")) + stopCost(isStay),
        Food: Math.max(own.food ?? 0, paidFor("Food")) + stopCost(isFood),
        Transport: Math.max(beyondStops, paidFor("Transport")) + stopCost(isTravel),
        Activities:
          paidFor("Activities") + stopCost((a) => !isStay(a) && !isFood(a) && !isTravel(a)),
        Shopping: paidFor("Shopping"),
        Other: paidFor("Other"),
      };
  const total = planned
    ? planned.total
    : Object.values(byCategory).reduce((a, b) => a + b, 0) + transit;

  const missing: Array<"hotel" | "food"> = [];
  let someMeals = false;
  const end = trip.endDate ? new Date(trip.endDate) : null;
  // Once it's over, what was paid is the whole of it.
  const over = trip.status === "completed" || (!!end && end.getTime() + 86_400_000 < +today);
  const missingFares = over ? [] : legs.filter((l) => l.fare === undefined && !l.stops);
  if (!planned && !over) {
    const booked = stops.some((a) => isStay(a) && priceOf(a)) || paidFor("Accommodation") > 0;
    if (Number(trip.days) > 1 && own.hotel === undefined && !booked) missing.push("hotel");
    // One priced lunch isn't the food for a whole trip.
    const meals = stops.filter((a) => isFood(a) && num(a.cost)).length;
    if (own.food === undefined && meals < Number(trip.days || 1)) {
      // Whatever food is in the total is in it: never call that "not included".
      if (byCategory.Food > 0) someMeals = true;
      else missing.push("food");
    }
  }
  const rest = budget - total;
  return {
    budget,
    paid,
    other,
    own,
    byCategory,
    transit,
    buffer: planned?.buffer ?? 0,
    planned: Boolean(planned),
    /** How many people the total is for. */
    people,
    total,
    /** What's still to be paid by our estimate. With `paid` it makes up the total. */
    estimated: Math.max(0, total - paid),
    paidBy: Object.fromEntries(Object.keys(byCategory).map((c) => [c, paidFor(c)])),
    missing,
    /** Journeys between cities that nobody has put a fare on. */
    missingFares,
    /** Some food is counted, but not a meal for every day. */
    someMeals,
    left: (missing.length || missingFares.length || someMeals) && rest >= 0 ? null : rest,
  };
}

/** "Hotel and food aren't included", "Only some meals are counted", or "". */
export function notIncluded({
  missing: figures,
  missingFares = [],
  someMeals,
}: {
  missing: string[];
  missingFares?: unknown[];
  someMeals?: boolean;
}) {
  const missing = [...figures, ...(missingFares.length ? ["some fares between cities"] : [])];
  const meals = someMeals ? "nly some meals are counted" : "";
  if (!missing.length) return meals && `O${meals}`;
  const names = missing.join(", ").replace(/, ([^,]*)$/, " and $1");
  return `${names[0].toUpperCase()}${names.slice(1)} ${missing.length > 1 || missingFares.length ? "aren't" : "isn't"} included${meals && ` and o${meals}`}`;
}
