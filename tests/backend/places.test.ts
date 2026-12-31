/** @vitest-environment node */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { NotificationModel, TripModel } from "@shared/schema";
import {
  arrangePlaces,
  citiesSeen,
  cityDays,
  cityLine,
  cityNames,
  cityToday,
  keepFares,
  missingFares,
  placeOn,
  placesOf,
  sameCity,
  type Place,
} from "@shared/places";
import { notIncluded, tripMoney } from "@shared/tripMoney";
import { app } from "../../server/index";
import { PendingAgentActionModel } from "../../server/models/PendingAgentAction";
import { clearDB, closeDB, connectDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";

const J: Place = { id: "j", name: "Jaipur", days: 2 };
const A: Place = { id: "a", name: "Agra", days: 1, fare: 900 };
const D: Place = { id: "d", name: "Delhi", days: 2, fare: 0 };
const stop = (id: string, x = {}) => ({ id, title: id, time: "10:00", type: "sightseeing", ...x });
const day = (i: number, ...ids: string[]) => ({
  day: i + 1,
  dayIndex: i,
  activities: ids.map((id) => stop(id, { votes: 1, userVotes: { u: 1 } })),
});
const tour = (over = {}) => ({
  destination: "Jaipur",
  days: 5,
  places: [J, A, D],
  itinerary: [day(0, "fort"), day(1, "palace"), day(2, "taj"), day(3, "gate"), day(4, "tomb")],
  ...over,
});
const plan = (days: any[]) => days.map((d) => d.activities.map((a: any) => a.id).join("+"));

describe("which city a day is in", () => {
  it("counts through the cities, and a travel day belongs to the city you arrive in", () => {
    expect([0, 1, 2, 3, 4].map((i) => placeOn(tour(), i).name)).toEqual([
      "Jaipur",
      "Jaipur",
      "Agra",
      "Delhi",
      "Delhi",
    ]);
    expect(placeOn(tour(), 2).from).toBe("Jaipur");
    expect(placeOn(tour(), 1).from).toBeUndefined();
    expect(cityLine(tour(), 2)).toBe("Jaipur to Agra");
    expect(cityLine(tour(), 4)).toBe("Delhi");
  });

  it("treats an old trip as one city, and says nothing about it", () => {
    const old = { destination: "Goa", days: 3 };
    expect(placesOf(old).map((p) => [p.name, p.days])).toEqual([["Goa", 3]]);
    expect(cityLine(old, 1)).toBe("");
    expect(missingFares(old)).toEqual([]);
  });

  it("trusts the trip's own day count when the two disagree", () => {
    expect(placesOf(tour({ days: 7 })).map((p) => p.days)).toEqual([2, 1, 4]);
    expect(placesOf(tour({ days: 3 })).map((p) => p.days)).toEqual([2, 1]);
  });

  it("knows a city typed twice", () => {
    expect(sameCity("Agra", "agra, Uttar Pradesh")).toBe(true);
    expect(sameCity("Hyderabad, India", "Hyderabad, Pakistan")).toBe(false);
  });
});

describe("the city you're in today", () => {
  const at = (iso: string) =>
    cityToday(tour({ startDate: "2027-03-10" }), new Date(`${iso}T12:00`));
  it("is the first before the trip, the day's on it, and the last after", () => {
    expect(["2027-03-01", "2027-03-11", "2027-03-12", "2027-03-13", "2027-04-01"].map(at)).toEqual([
      "Jaipur",
      "Jaipur",
      "Agra",
      "Delhi",
      "Delhi",
    ]);
    expect(cityToday(tour())).toBe("Jaipur");
    expect(cityNames(tour({ places: [J, A, { ...J, id: "j2" }] }))).toEqual(["Jaipur", "Agra"]);
  });
});

describe("changing the cities", () => {
  it("moves whole days when cities swap", () => {
    const r = arrangePlaces(tour(), [D, J, A]);
    expect(plan(r.itinerary)).toEqual(["gate", "tomb", "fort", "palace", "taj"]);
    expect(r.itinerary.map((d) => [d.day, d.dayIndex])).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
    ]);
    expect(r.itinerary[0].activities[0].userVotes).toEqual({ u: 1 });
    expect(r.lost).toEqual([]);
    expect(r.places[0].fare).toBeUndefined();
  });

  it("adds empty days, and leaves every stop where it was", () => {
    const more = arrangePlaces(tour(), [J, { ...A, days: 2 }, D]);
    expect(plan(more.itinerary)).toEqual(["fort", "palace", "taj", "", "gate", "tomb"]);
    const city = arrangePlaces(tour(), [J, A, { id: "new", name: "Pushkar", days: 1 }, D]);
    expect(plan(city.itinerary)).toEqual(["fort", "palace", "taj", "", "gate", "tomb"]);
  });

  it("names the stops a removed city leaves behind, and moves them to the city before it", () => {
    const r = arrangePlaces(tour(), [J, D]);
    expect(r.lost).toMatchObject([
      { id: "taj", votes: 1, city: "Agra", day: 3, toDay: 2, toCity: "Jaipur" },
    ]);
    expect(plan(r.itinerary)).toEqual(["fort", "palace+taj", "gate", "tomb"]);
    expect(plan(arrangePlaces(tour(), [J, D], "delete").itinerary)).toEqual([
      "fort",
      "palace",
      "gate",
      "tomb",
    ]);
  });

  it("puts the first city's stops on day 1 when that city goes", () => {
    const r = arrangePlaces(tour(), [A, D]);
    expect(plan(r.itinerary)).toEqual(["taj+fort+palace", "gate", "tomb"]);
  });

  it("keeps a shortened city's stops on its last day", () => {
    const r = arrangePlaces(tour(), [{ ...J, days: 1 }, A, D]);
    expect(plan(r.itinerary)).toEqual(["fort+palace", "taj", "gate", "tomb"]);
    expect(r.lost).toMatchObject([{ id: "palace", toDay: 1, toCity: "Jaipur" }]);
  });

  it("never loses a stop, whatever changes", () => {
    const all = tour()
      .itinerary.flatMap((d) => d.activities.map((a: any) => a.id))
      .sort();
    const n: Place = { id: "n", name: "Pushkar", days: 3 };
    for (const next of [[A], [D, A], [n], [n, A, J], [{ ...D, days: 1 }, n, { ...J, days: 4 }]])
      expect(
        arrangePlaces(tour(), next)
          .itinerary.flatMap((d) => d.activities.map((a: any) => a.id))
          .sort(),
      ).toEqual(all);
  });

  it("copes with a plan shorter or longer than the trip", () => {
    const short = arrangePlaces(tour({ itinerary: [day(0, "fort")] }), [A, J, D]);
    expect(plan(short.itinerary)).toEqual(["", "fort", "", "", ""]);
    const long = arrangePlaces(tour({ itinerary: [...tour().itinerary, day(5, "extra")] }), [
      J,
      A,
      D,
    ]);
    expect(plan(long.itinerary)[4]).toBe("tomb+extra");
    expect(arrangePlaces(tour({ itinerary: undefined }), [A, J]).itinerary).toEqual([]);
  });

  it("keeps skipped stops on the day that matches", () => {
    const voting = { skipped: [{ dayIndex: 2, activity: stop("zoo") }] };
    expect(arrangePlaces(tour({ voting }), [A, J, D]).skipped?.[0].dayIndex).toBe(0);
    expect(arrangePlaces(tour({ voting }), [J, D]).skipped?.[0].dayIndex).toBe(1);
  });

  it("keeps dates with the position and drops the way to a moved stop", () => {
    const itinerary = tour().itinerary.map((d, i) => ({ ...d, date: `2090-06-0${i + 1}` }));
    itinerary[2].activities[0] = { ...itinerary[2].activities[0], routeFromPrevious: "x" } as any;
    const r = arrangePlaces(tour({ itinerary }), [J, D]);
    expect(r.itinerary.map((d) => d.date)).toEqual([
      "2090-06-01",
      "2090-06-02",
      "2090-06-03",
      "2090-06-04",
    ]);
    expect(r.itinerary[1].activities[1].routeFromPrevious).toBeUndefined();
  });

  it("clears only the fares whose journey changed", () => {
    expect(keepFares([J, A, D], [J, D, A]).map((p) => p.fare)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const swapped = keepFares([J, A, D], [A, D, J]);
    expect(swapped.map((p) => p.fare)).toEqual([undefined, 0, undefined]);
    expect(keepFares([J, A, D], [J, { ...A, name: "Mathura" }, D]).map((p) => p.fare)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("fares in the budget", () => {
  const money = (over = {}) =>
    tripMoney({
      ...tour({ itinerary: [] }),
      groupSize: 2,
      currency: "INR",
      budget: 50000,
      costBreakdown: { ownHotel: 1000, ownFood: 1000 },
      ...over,
    });

  it("counts them once, for everyone, under transport", () => {
    expect(money().byCategory.Transport).toBe(900);
    expect(money().missingFares).toEqual([]);
    expect(money().left).toBe(50000 - 2900);
  });

  it("says when one is missing and shows no amount left", () => {
    const m = money({ places: [J, { ...A, fare: undefined }, D] });
    expect(m.missingFares).toMatchObject([{ from: "Jaipur", to: "Agra" }]);
    expect(m.left).toBeNull();
    expect(notIncluded(m)).toBe("Some fares between cities aren't included");
    expect(notIncluded({ missing: ["hotel", "food"], missingFares: [1] })).toBe(
      "Hotel, food and some fares between cities aren't included",
    );
  });

  it("doesn't count a fare again when that day's train has a price", () => {
    const itinerary = [
      day(0),
      day(1),
      { activities: [stop("train", { type: "train", cost: 700 })] },
    ];
    expect(money({ itinerary }).byCategory.Transport).toBe(900);
    const unset = money({ itinerary, places: [J, { ...A, fare: undefined }, D] });
    expect(unset.byCategory.Transport).toBe(700);
    expect(unset.missingFares).toEqual([]);
  });

  it("adds a priced train to the local travel worked out for a drafted trip", () => {
    const costBreakdown = { gettingThere: 0, transport: 2000, accommodation: 1, food: 1 };
    const itinerary = [
      day(0),
      day(1),
      { activities: [stop("train", { type: "train", cost: 900 })] },
    ];
    const places = [J, { ...A, fare: undefined }, D];
    expect(money({ costBreakdown }).byCategory.Transport).toBe(2900);
    expect(money({ costBreakdown, itinerary, places }).byCategory.Transport).toBe(2900);
    expect(money({ costBreakdown, itinerary }).byCategory.Transport).toBe(2900);
  });

  it("uses what was paid once that's more", () => {
    const expenses = [{ category: "Transport", amount: 1500, currency: "INR" }];
    expect(money({ expenses }).byCategory.Transport).toBe(1500);
  });
});

describe("PUT /trips/:id/places", () => {
  beforeAll(connectDB);
  afterAll(closeDB);
  beforeEach(clearDB);

  async function setUp(over = {}) {
    const person = async (email: string) => {
      const r = await request(app)
        .post("/api/v1/auth/signup")
        .send(createUser({ email, firstName: "Asha" }));
      return { id: r.body.user.id, as: { Authorization: `Bearer ${r.body.token}` } };
    };
    const owner = await person("places-owner@example.com");
    const made = await request(app)
      .post("/api/v1/trips")
      .set(owner.as)
      .send({
        ...createTrip(owner.id),
        origin: undefined,
        destination: "ignored",
        days: 1,
        startDate: "2090-06-01",
        endDate: "2090-06-01",
        currency: "INR",
        groupSize: 2,
        places: [
          { name: "Jaipur", days: 2, fare: 5 },
          { name: "Agra", days: 1, fare: 900 },
          { name: "Delhi", days: 2 },
        ],
        itinerary: tour().itinerary,
        ...over,
      });
    const id = made.body.id;
    const put = (places: any[], body = {}, as: object = owner.as) =>
      request(app)
        .put(`/api/v1/trips/${id}/places`)
        .set(as as any)
        .send({ places, ...body });
    return { owner, person, made, id, put, cities: made.body.places as Place[] };
  }

  it("works out the first place, the days and the last day from the cities", async () => {
    const { made } = await setUp();
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ destination: "Jaipur", days: 5 });
    expect(made.body.endDate).toMatch(/^2090-06-05/);
    expect(made.body.places.map((p: Place) => [p.name, p.days, p.fare])).toEqual([
      ["Jaipur", 2, undefined],
      ["Agra", 1, 900],
      ["Delhi", 2, undefined],
    ]);
  });

  it("stores no list for one city, and refuses six, a repeat in a row and too many days", async () => {
    const { made, put } = await setUp({ places: [{ name: "Goa", days: 3 }] });
    expect(made.body).toMatchObject({ destination: "Goa", days: 3 });
    expect(made.body.places).toBeUndefined();
    const n = (name: string, days = 1) => ({ name, days });
    for (const bad of [
      ["A", "B", "C", "D", "E", "F"].map((x) => n(x)),
      [n("Agra"), n("Agra, India")],
      [n("Agra", 300), n("Delhi", 100)],
      [n("Agra", 0), n("Delhi")],
      [n(" "), n("Delhi")],
      [],
    ])
      expect((await put(bad)).status, JSON.stringify(bad)).toBe(400);
  });

  it("asks before a day with stops goes, then does what was asked", async () => {
    const { put, cities, id } = await setUp();
    const without = [cities[0], cities[2]];
    const asked = await put(without);
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({ code: "STOPS_WITHOUT_A_DAY", stops: [{ id: "taj" }] });
    expect((await TripModel.findById(id).lean())!.days).toBe(5);

    // They only agreed to lose what they were shown.
    expect((await put(without, { stops: "delete", lost: [] })).status).toBe(409);

    const moved = await put(without, { stops: "move" });
    expect(moved.status).toBe(200);
    expect(moved.body.moved).toMatchObject([{ id: "taj", toDay: 2, toCity: "Jaipur" }]);
    expect(moved.body.trip.days).toBe(4);
    expect(moved.body.trip.endDate).toMatch(/^2090-06-04/);
    expect(plan(moved.body.trip.itinerary)).toEqual(["fort", "palace+taj", "gate", "tomb"]);
  });

  it("deletes only what was named", async () => {
    const { put, cities } = await setUp();
    const r = await put([cities[0], cities[2]], { stops: "delete", lost: ["taj"] });
    expect(plan(r.body.trip.itinerary)).toEqual(["fort", "palace", "gate", "tomb"]);
  });

  it("keeps a vote that lands while the cities change", async () => {
    const { put, cities, id, owner } = await setUp();
    const [a] = await Promise.all([
      put([cities[2], cities[0], cities[1]]),
      request(app)
        .post(`/api/v1/trips/${id}/itinerary/vote`)
        .set(owner.as)
        .send({ dayIndex: 0, activityId: "fort", vote: 1 }),
    ]);
    expect(a.status).toBe(200);
    const saved: any = await TripModel.findById(id).lean();
    expect(plan(saved.itinerary)).toEqual(["gate", "tomb", "fort", "palace", "taj"]);
    expect(saved.itinerary[2].activities[0].votes).toBeGreaterThan(0);
  });

  it("is refused when a friend changed the cities first", async () => {
    const { made, put, cities } = await setUp();
    const base = citiesSeen(made.body);
    // Same cities, another fare: still newer than the form that's open elsewhere.
    const dearer = [cities[0], { ...cities[1], fare: 3000 }, cities[2]];
    expect((await put(dearer, { base })).status).toBe(200);
    expect((await put([cities[2], cities[0], cities[1]], { base })).status).toBe(409);
  });

  it("doesn't bring back a fare in the old money", async () => {
    const { made, id, owner, put, cities } = await setUp();
    await request(app).put(`/api/v1/trips/${id}`).set(owner.as).send({ currency: "USD" });
    expect((await put(cities, { base: citiesSeen(made.body) })).status).toBe(409);
  });

  it("refuses a change that names a day from before the cities moved", async () => {
    const { made, id, owner, put, cities } = await setUp({
      itinerary: [day(0, "a", "b"), day(1, "c"), day(2, "d"), day(3), day(4)],
    });
    const seen = { itinerary: made.body.itinerary, cities: cityDays(made.body) };
    expect((await put([cities[1], cities[0], cities[2]])).status).toBe(200);
    const send = (verb: "put" | "post", path: string, body: object) =>
      request(app)[verb](`/api/v1/trips/${id}/itinerary/${path}`).set(owner.as).send(body);
    expect((await send("put", "reorder", seen)).status).toBe(409);
    expect((await send("put", "reorder", { itinerary: seen.itinerary })).status).toBe(409);
    const add = { dayIndex: 2, activity: { title: "Lunch" } };
    expect((await send("post", "activity", { ...add, cities: seen.cities })).status).toBe(409);
    const now: any = await TripModel.findById(id).lean();
    expect(plan(now.itinerary)[0]).toBe(plan(seen.itinerary)[2]);
    expect((await send("post", "activity", { ...add, cities: cityDays(now) })).status).toBe(201);
    // A page that has seen the change can move and rearrange as ever.
    const fresh: any = await TripModel.findById(id).lean();
    const itinerary = fresh.itinerary.map((d: any, i: number) => ({ ...d, dayIndex: i }));
    itinerary[1].activities.reverse();
    const moved = await send("put", "reorder", { itinerary, cities: cityDays(fresh) });
    expect(moved.status).toBe(200);
    const [first] = moved.body.itinerary[1].activities;
    const to = { dayIndex: 1, toDayIndex: 4, data: { title: first.title } };
    const put1 = (cities: string) => send("put", `activity/${first.id}`, { ...to, cities });
    expect((await put1("x:1")).status).toBe(409);
    expect((await put1(cityDays(fresh))).status).toBe(200);
  });

  it("keeps hotel and food figures people typed when only the order changes", async () => {
    const { id, put, cities } = await setUp();
    const costBreakdown = { ownHotel: 12000, ownFood: 0, gettingThere: 5 };
    await TripModel.updateOne({ _id: id }, { $set: { costBreakdown } });
    await put([cities[1], cities[0], cities[2]]);
    const saved: any = await TripModel.findById(id).lean();
    expect(saved.costBreakdown).toEqual({ ownHotel: 12000, ownFood: 0 });
  });

  it("counts another city of the same length and name as a new one", async () => {
    const { put, cities } = await setUp();
    const swapped = [cities[0], { name: "Agra", days: 1 }, cities[2]];
    const asked = await put(swapped);
    expect(asked.status).toBe(409);
    const lost = asked.body.stops.map((s: any) => s.id);
    const r = await put(swapped, { stops: "delete", lost });
    expect(plan(r.body.trip.itinerary)[2]).toBe("");
  });

  it("doesn't read an empty fare as free", async () => {
    const { put, cities } = await setUp();
    for (const fare of [null, "", [], true, -1])
      expect((await put([cities[0], { ...cities[1], fare }])).status).toBe(400);
  });

  it("goes back to one place, and that trip is like any other", async () => {
    const { put, cities, id } = await setUp();
    await put([cities[0]], { stops: "move" });
    const saved: any = await TripModel.findById(id).lean();
    expect(saved.places).toBeUndefined();
    expect(saved).toMatchObject({ destination: "Jaipur", days: 2 });
  });

  it("only lets the organiser and editors do it", async () => {
    const { put, cities, id, person } = await setUp();
    const other = await person("places-other@example.com");
    const next = [cities[1], cities[0], cities[2]];
    expect((await put(next, {}, other.as)).status).toBe(404);
    const as = (role: string) =>
      TripModel.updateOne(
        { _id: id },
        { $set: { collaborators: [{ userId: other.id, role, joinedVia: "email" }] } },
      );
    await as("viewer");
    expect((await put(next, {}, other.as)).status).toBe(404);
    await as("editor");
    expect((await put(next, {}, other.as)).status).toBe(200);
  });

  it("closes Atlas's open cards and tells the others", async () => {
    const { put, cities, id, owner, person } = await setUp();
    const friend = await person("places-friend@example.com");
    await TripModel.updateOne(
      { _id: id },
      { $set: { collaborators: [{ userId: friend.id, role: "editor", joinedVia: "email" }] } },
    );
    await PendingAgentActionModel.create({
      userId: owner.id,
      tripId: id,
      toolName: "apply_trip_changes",
      action: "undo",
      args: { a: 1 },
      actionHash: "x",
      summary: "x",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await put([cities[1], cities[0], cities[2]]);
    expect(await PendingAgentActionModel.countDocuments({ tripId: id })).toBe(0);
    const told = await NotificationModel.findOne({ userId: friend.id, tripId: id }).lean();
    expect(told?.message).toBe("Your trip is now Agra (1 day), Jaipur (2 days), Delhi (2 days).");
  });

  it("won't let the old forms break the list", async () => {
    const { id, owner } = await setUp();
    const update = (body: object) =>
      request(app).put(`/api/v1/trips/${id}`).set(owner.as).send(body);
    expect((await update({ days: 3 })).status).toBe(409);
    expect((await update({ destination: "Goa" })).status).toBe(409);
    const trim = await request(app)
      .put(`/api/v1/trips/${id}/itinerary/trim`)
      .set(owner.as)
      .send({ days: 2 });
    expect(trim.status).toBe(409);
    // Sent back unchanged, as the form does, with a wrong last day.
    const r = await update({
      destination: "Jaipur",
      days: 5,
      startDate: "2090-07-01",
      endDate: "2090-07-02",
    });
    expect(r.status).toBe(200);
    expect(r.body.endDate).toMatch(/^2090-07-05/);
  });

  it("clears fares that were for another number of people or other money", async () => {
    const { id, owner } = await setUp();
    const update = (body: object) =>
      request(app).put(`/api/v1/trips/${id}`).set(owner.as).send(body);
    expect((await update({ groupSize: 2, notes: "x" })).body.places[1].fare).toBe(900);
    expect((await update({ groupSize: 4 })).body.places[1].fare).toBeUndefined();
    // A one-city trip has no list to clear.
    await TripModel.updateOne({ _id: id }, { $unset: { places: "" } });
    expect((await update({ groupSize: 5 })).status).toBe(200);
  });

  it("shows guests, invites and shared pages the cities but never the fares", async () => {
    const { id, owner } = await setUp();
    const invite = await request(app).post(`/api/v1/trips/${id}/invite`).set(owner.as).send({});
    const link = `/api/v1/trips/invite/${invite.body.inviteToken}`;
    const joined = await request(app)
      .post(`${link}/join`)
      .send({ displayName: "Ravi", over18: true, agreed: true });
    const cookie = joined.headers["set-cookie"][0];
    await request(app).post(`/api/v1/trips/${id}/share`).set(owner.as).send({ isPublic: true });
    const { shareId } = (await TripModel.findById(id).lean())!;
    for (const r of [
      await request(app).get(link),
      await request(app).get(`/api/v1/trips/public/${shareId}`),
      await request(app).get(`/api/v1/trips/${id}`).set("Cookie", cookie),
      await request(app).get("/api/v1/trips?light=true").set("Cookie", cookie),
    ]) {
      expect(r.status).toBe(200);
      const trip = Array.isArray(r.body) ? r.body[0] : r.body;
      expect(trip.places.map((p: Place) => p.name)).toEqual(["Jaipur", "Agra", "Delhi"]);
      expect(JSON.stringify(r.body)).not.toMatch(/fare|:900\b/);
    }
  });
});
