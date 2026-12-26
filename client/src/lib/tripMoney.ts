import { isFood, plannedSpending } from "@shared/planned";
import { splitByCurrency } from "@/lib/expenseTotals";
import type { Trip } from "@/types/api.types";

const num = (v: unknown) => Math.max(0, Number(v) || 0);

/**
 * What's planned and paid, and what a trip's total still leaves out. `left` is
 * null while hotel or food has no figure: the rest of the budget isn't spare.
 */
export function tripMoney(trip: Trip, today = new Date()) {
  const budget = Number(trip.totalBudget || trip.budget || 0);
  const expenses = (trip.expenses ?? []) as any[];
  const { inTripCurrency: paid, other } = splitByCurrency(expenses, trip.currency);
  const stops = (Array.isArray(trip.itinerary) ? trip.itinerary : []).flatMap(
    (d) => (d.activities ?? []) as any[],
  );
  const stopCost = stops.reduce((sum, a) => sum + num(a.cost) + num(a.entryFee), 0);
  const transit = num((trip as any).transitEstimate);
  // Trips drafted with calculated costs also count the stay, food and so on.
  const planned = plannedSpending(trip as any, expenses);
  const total = planned ? planned.total : paid + stopCost + transit;

  const missing: Array<"hotel" | "food"> = [];
  const end = trip.endDate ? new Date(trip.endDate) : null;
  // Once it's over, what was paid is the whole of it.
  const over = trip.status === "completed" || (!!end && end.getTime() + 86_400_000 < +today);
  if (!planned && !over) {
    const booked = stops.some(
      (a) => /^(hotel|stay|accommodation)$/i.test(a.type || "") && num(a.cost),
    );
    if (Number(trip.days) > 1 && !booked && !expenses.some((e) => e.category === "Accommodation"))
      missing.push("hotel");
    // One priced lunch isn't the food for a whole trip.
    const meals = stops.filter((a) => isFood(a) && num(a.cost)).length;
    if (meals < Number(trip.days || 1)) missing.push("food");
  }
  const rest = budget - total;
  return {
    budget,
    paid,
    other,
    stopCost,
    transit,
    planned,
    total,
    missing,
    left: missing.length && rest >= 0 ? null : rest,
  };
}

/** "Hotel and food aren't included", or "". */
export function notIncluded(missing: string[]) {
  if (!missing.length) return "";
  const names = missing.join(" and ");
  return `${names[0].toUpperCase()}${names.slice(1)} ${missing.length > 1 ? "aren't" : "isn't"} included`;
}
