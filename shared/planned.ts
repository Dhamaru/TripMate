// What a saved trip is set to cost. Kept apart from tripCost.ts so a page that
// only needs this doesn't load the city price table.

export interface PlannedStop {
  type?: string;
  cost?: number;
  entryFee?: number;
}

export const isFood = (a: { type?: string }) => /^(restaurant|cafe|bar)$/i.test(a.type || "");
/** A room. Its price is for everyone, like a journey's. */
export const isStay = (a: { type?: string }) => /^(hotel|stay|accommodation)$/i.test(a.type || "");
export const isTravel = (a: { type?: string }) =>
  /^(travel|transport|flight|train|bus|car)$/i.test(a.type || "");

interface SavedTrip {
  currency?: string;
  groupSize?: number | string;
  transitEstimate?: number;
  costBreakdown?: Record<string, unknown>;
  itinerary?: { activities?: PlannedStop[] }[];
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
    if (isStay(a)) stops.Accommodation += price;
    else if (isTravel(a)) stops.Transport += price;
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
