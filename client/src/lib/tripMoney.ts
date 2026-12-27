import { isFood, isTravel, plannedSpending } from "@shared/planned";
import { normalizeCurrency } from "@shared/currency";
import { splitByCurrency } from "@/lib/expenseTotals";
import type { Trip } from "@/types/api.types";

const num = (v: unknown) => Math.max(0, Number(v) || 0);

const isStay = (a: any) => /^(hotel|stay|accommodation)$/i.test(a.type || "");
const priceOf = (a: any) => num(a.cost) + num(a.entryFee);

/**
 * What's planned and paid, and what a trip's total still leaves out. `left` is
 * null while hotel or food has no figure: the rest of the budget isn't spare.
 * `rates` turns expenses in another currency into the trip's. Abroad, a stop's price
 * is for one person, as its form says, except a stay or a journey, which is for everyone.
 */
export function tripMoney(
  trip: Trip,
  rates: Record<string, number> = {},
  abroad = false,
  today = new Date(),
) {
  const people = abroad ? Math.max(1, Number(trip.groupSize) || 1) : 1;
  const currency = normalizeCurrency(trip.currency);
  const budget = Number(trip.totalBudget || trip.budget || 0);
  const expenses = ((trip.expenses ?? []) as any[]).map((e) => {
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
  const costs = ((trip as any).costBreakdown ?? {}) as Record<string, unknown>;
  const figure = (v: unknown) => (typeof v === "number" && v >= 0 ? v : undefined);
  const own = { hotel: figure(costs.ownHotel), food: figure(costs.ownFood) };

  // A figure of your own stands in for what the stops say about the same thing.
  const covered = (a: any) =>
    (own.food !== undefined && isFood(a)) || (own.hotel !== undefined && isStay(a));
  const itinerary = (Array.isArray(trip.itinerary) ? trip.itinerary : []).map((d) => ({
    ...d,
    activities: ((d.activities ?? []) as any[]).filter((a) => !covered(a)),
  }));
  const stops = itinerary.flatMap((d) => d.activities);
  const stopCost = (is: (a: any) => boolean) =>
    stops
      .filter(is)
      .reduce((sum, a) => sum + priceOf(a) * (isStay(a) || isTravel(a) ? 1 : people), 0);
  const transit = num((trip as any).transitEstimate);
  // Trips drafted with calculated costs also count the stay, food and so on.
  const planned = plannedSpending(
    {
      ...(trip as any),
      currency,
      itinerary,
      costBreakdown: {
        ...costs,
        accommodation: own.hotel ?? costs.accommodation,
        food: own.food ?? costs.food,
      },
    },
    expenses,
  );
  const byCategory: Record<string, number> = planned
    ? planned.byCategory
    : {
        Accommodation: Math.max(own.hotel ?? 0, paidFor("Accommodation")) + stopCost(isStay),
        Food: Math.max(own.food ?? 0, paidFor("Food")) + stopCost(isFood),
        Transport: paidFor("Transport") + stopCost(isTravel),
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
    /** How many people the tickets and meals in the total are for, when that was counted. */
    people: !planned && stops.some((a) => !isStay(a) && !isTravel(a) && priceOf(a)) ? people : 1,
    total,
    /** What's still to be paid by our estimate. With `paid` it makes up the total. */
    estimated: Math.max(0, total - paid),
    paidBy: Object.fromEntries(Object.keys(byCategory).map((c) => [c, paidFor(c)])),
    missing,
    /** Some food is counted, but not a meal for every day. */
    someMeals,
    left: (missing.length || someMeals) && rest >= 0 ? null : rest,
  };
}

/** "Hotel and food aren't included", "Only some meals are counted", or "". */
export function notIncluded({ missing, someMeals }: { missing: string[]; someMeals?: boolean }) {
  const meals = someMeals ? "nly some meals are counted" : "";
  if (!missing.length) return meals && `O${meals}`;
  const names = missing.join(" and ");
  return `${names[0].toUpperCase()}${names.slice(1)} ${missing.length > 1 ? "aren't" : "isn't"} included${meals && ` and o${meals}`}`;
}
