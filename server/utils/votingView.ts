import type { Voting } from "@shared/schema";
import { notIncluded, tripMoney } from "@shared/tripMoney";
import { normalizeCurrency } from "@shared/currency";

export const stopsOf = (itinerary: any): any[] =>
  (Array.isArray(itinerary) ? itinerary : []).flatMap((d) => d?.activities ?? []);

export const votingClosed = (trip: any, now = new Date()): boolean =>
  Boolean(
    trip?.voting?.closedAt || (trip?.voting?.closesAt && new Date(trip.voting.closesAt) <= now),
  );

/** One person's share of what the Budget tab adds up to. Null until something has a price. */
function costEach(trip: any) {
  const money = tripMoney(trip);
  if (money.total <= 0) return null;
  return {
    amount: Math.round(money.total / money.people),
    currency: normalizeCurrency(trip.currency),
    people: money.people,
    note: [
      notIncluded(money),
      Object.keys(money.other).length ? "Spending in other currencies isn't counted" : "",
    ]
      .filter(Boolean)
      .join(". "),
  };
}

/**
 * What the browser is told about a trip's vote; nothing for a trip that never had a
 * deadline. `show` is how this viewer sees a stop. The share is worked out here because
 * friends who join to vote are never sent prices or the budget.
 */
export function votingView(trip: any, show: (activity: any) => any) {
  const v: Voting | undefined = trip?.voting;
  if (!v || !(v.closesAt || v.closedAt || v.skipped?.length)) return {};
  const inPlan = new Set(stopsOf(trip.itinerary).map((a) => String(a?.id)));
  const toDecide = (v.toDecide ?? []).filter((id) => inPlan.has(id));
  const on = Boolean(v.closedAt) && toDecide.length === 0 && inPlan.size > 0;
  return {
    voting: {
      closesAt: v.closesAt,
      closedAt: v.closedAt,
      toDecide,
      skipped: (v.skipped ?? [])
        .filter((s) => !inPlan.has(String(s.activity?.id)))
        .map((s) => ({ dayIndex: s.dayIndex, activity: show(s.activity) })),
      on,
      ...(on ? { each: costEach(trip) } : {}),
    },
  };
}
