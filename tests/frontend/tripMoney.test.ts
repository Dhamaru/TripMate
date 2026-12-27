import { describe, expect, it } from "vitest";
import { notIncluded, tripMoney } from "@shared/tripMoney";

const trip = (over: object) =>
  ({ destination: "Paris", days: 3, budget: 1000, currency: "EUR", itinerary: [], ...over }) as any;
const paid = (category: string, amount: number) => ({ category, amount, currency: "EUR" });
const lunch = { type: "restaurant", cost: 20 };

describe("tripMoney", () => {
  it("never calls the rest spare while hotel and food have no figure", () => {
    const m = tripMoney(trip({ itinerary: [{ activities: [{ entryFee: 30 }, lunch] }] }));
    expect(m).toMatchObject({ total: 50, left: null, missing: ["hotel"], someMeals: true });
    expect(notIncluded(m)).toBe("Hotel isn't included and only some meals are counted");
    expect(notIncluded(tripMoney(trip({})))).toBe("Hotel and food aren't included");
    expect(notIncluded({ missing: [], someMeals: true })).toBe("Only some meals are counted");
    expect(notIncluded({ missing: ["hotel"] })).toBe("Hotel isn't included");
  });

  it("counts them once a room is paid and every day has a priced meal", () => {
    const day = { activities: [lunch] };
    const m = tripMoney(
      trip({ itinerary: [day, day, day], expenses: [paid("Accommodation", 300)] }),
    );
    expect(m).toMatchObject({ total: 360, left: 640, missing: [] });
  });

  it("keeps estimates and money spent apart, and they add up to the total", () => {
    const m = tripMoney(
      trip({ itinerary: [{ activities: [lunch] }], expenses: [paid("Shopping", 5)] }),
    );
    expect(m).toMatchObject({ total: 25, estimated: 20, paid: 5 });
    expect(m.paidBy).toMatchObject({ Food: 0, Shopping: 5 });
  });

  it("still says when a trip is over budget", () => {
    expect(tripMoney(trip({ expenses: [paid("Shopping", 1200)] })).left).toBe(-200);
  });

  it("asks for no room on a day trip, and nothing once the trip is over", () => {
    expect(tripMoney(trip({ days: 1 })).missing).toEqual(["food"]);
    expect(tripMoney(trip({ status: "completed" })).left).toBe(1000);
  });

  it("uses the calculated costs of a drafted trip", () => {
    const costBreakdown = {
      gettingThere: 0,
      accommodation: 400,
      food: 200,
      transport: 0,
      misc: 60,
    };
    expect(tripMoney(trip({ costBreakdown }))).toMatchObject({ total: 660, left: 340 });
  });

  it("takes your own hotel and food figures, and 0 is one of them", () => {
    const own = trip({ costBreakdown: { ownHotel: 300, ownFood: 0 } });
    expect(tripMoney(own)).toMatchObject({ total: 300, left: 700, missing: [] });
    // Paying the hotel uses up the figure instead of adding to it.
    own.expenses = [paid("Accommodation", 120)];
    expect(tripMoney(own).total).toBe(300);
    // A priced lunch is part of the food figure.
    own.costBreakdown.ownFood = 90;
    own.itinerary = [{ activities: [lunch] }];
    expect(tripMoney(own).total).toBe(390);
  });

  it("files a priced hotel, meal or train under its own name, not Activities", () => {
    const activities = [{ type: "hotel", cost: 200 }, lunch, { type: "train", cost: 15 }];
    activities.push({ type: "museum", entryFee: 10 } as any);
    const m = tripMoney(trip({ itinerary: [{ activities }] }));
    expect(m.total).toBe(245);
    expect(m.byCategory).toMatchObject({
      Accommodation: 200,
      Food: 20,
      Transport: 15,
      Activities: 10,
    });
  });

  it("counts a ticket and a meal once per traveller abroad, a room and a train once", () => {
    const activities = [{ type: "museum", entryFee: 22 }, lunch, { type: "hotel", cost: 200 }];
    activities.push({ type: "train", cost: 15 } as any);
    const group = trip({ groupSize: "3", itinerary: [{ activities }] });
    expect(tripMoney(group, {}, true)).toMatchObject({
      total: 22 * 3 + 20 * 3 + 200 + 15,
      people: 3,
      byCategory: { Activities: 66, Food: 60, Accommodation: 200, Transport: 15 },
    });
    // Trips in India without calculated costs stay as they were.
    expect(tripMoney(group)).toMatchObject({ total: 257, people: 1 });
    // A figure of your own for food is already for everyone.
    group.costBreakdown = { ownFood: 90 };
    expect(tripMoney(group, {}, true).byCategory.Food).toBe(90);
    expect(tripMoney(trip({ groupSize: "", itinerary: [{ activities }] }), {}, true).total).toBe(
      257,
    );
  });

  it("counts an expense in the other currency only when there's a rate", () => {
    const t = trip({ expenses: [{ category: "Food", amount: 9000, currency: "INR" }] });
    expect(tripMoney(t, { INR: 0.01 })).toMatchObject({ paid: 90, other: {} });
    expect(tripMoney(t)).toMatchObject({ paid: 0, other: { INR: 9000 } });
  });
});
