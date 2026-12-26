/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { SessionModel, TripModel, UserModel } from "@shared/schema";
import { purgeOldGuests } from "../../server/scheduler";
import { deleteUserData } from "../../server/services/deleteUserData";

const DAY = 86400000;
const T0 = Date.UTC(2027, 0, 1, 6);
const at = (day: number) => vi.setSystemTime(T0 + day * DAY);
const date = (day: number) => new Date(Date.UTC(2027, 0, 1 + day));

const cookieOf = (res: any): string | undefined =>
  ([] as string[])
    .concat(res.headers["set-cookie"] ?? [])
    .filter((c) => /^token=[^;]/.test(c))
    .at(-1)
    ?.split(";")[0];

async function makeTrip(fields: Record<string, unknown> = {}) {
  return TripModel.create({
    userId: "owner",
    destination: "Goa",
    days: 3,
    budget: 1000,
    groupSize: 4,
    travelStyle: "standard",
    inviteToken: `inv${Math.random().toString(36).slice(2, 11)}`,
    inviteEnabled: true,
    inviteExpiresAt: new Date(Date.now() + 7 * DAY),
    // With coordinates, so opening the trip doesn't start a map-pin lookup: that
    // saves to the trip in the background, which counts as activity.
    itinerary: [
      {
        day: 1,
        dayIndex: 0,
        activities: [{ id: "a1", title: "Fort", time: "10:00", lat: 15.49, lon: 73.77 }],
      },
    ],
    ...fields,
  } as any);
}

async function join(trip: any, name = "Rohan") {
  const res = await request(app)
    .post(`/api/v1/trips/invite/${trip.inviteToken}/join`)
    .send({ displayName: name, over18: true, agreed: true });
  expect(res.status).toBe(200);
  return { id: res.body.user.id as string, cookie: cookieOf(res)! };
}

const open = (trip: any, cookie: string) =>
  request(app).get(`/api/v1/trips/${trip.id}`).set("Cookie", cookie);
const vote = (trip: any, cookie: string, value = 1) =>
  request(app)
    .post(`/api/v1/trips/${trip.id}/itinerary/vote`)
    .set("Cookie", cookie)
    .send({ dayIndex: 0, activityId: "a1", vote: value });
const spot = async (trip: any) =>
  ((await TripModel.findById(trip.id).lean()) as any).itinerary[0].activities[0];

describe("keeping room guests", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    await clearDB();
  });
  afterEach(() => vi.useRealTimers());

  it("lets a guest back in on day 8 and day 31 without a visit in between, still one vote", async () => {
    const trip = await makeTrip({ startDate: date(60), endDate: date(62) });
    const guest = await join(trip);
    expect((await vote(trip, guest.cookie)).status).toBe(200);

    at(8);
    expect((await open(trip, guest.cookie)).status).toBe(200);
    at(31);
    await purgeOldGuests();
    expect((await open(trip, guest.cookie)).status).toBe(200);
    expect((await vote(trip, guest.cookie)).status).toBe(200);
    expect((await spot(trip)).votes).toBe(1);
  });

  it("renews the session on a visit, at most once a day", async () => {
    const trip = await makeTrip({ startDate: date(500) });
    const guest = await join(trip);
    expect(cookieOf(await open(trip, guest.cookie))).toBeUndefined();

    at(300);
    const renewed = cookieOf(await open(trip, guest.cookie));
    expect(renewed).toBeTruthy();
    at(600);
    expect((await open(trip, renewed!)).status).toBe(200);
    expect((await open(trip, guest.cookie)).status).toBe(401);
  });

  it("keeps a guest until 7 days after the trip ends, then removes them and their vote", async () => {
    const trip = await makeTrip({ startDate: date(40), endDate: date(42) });
    const guest = await join(trip);
    await vote(trip, guest.cookie);

    at(49);
    expect(await purgeOldGuests()).toBe(0);
    at(50);
    expect(await purgeOldGuests()).toBe(1);
    expect(await UserModel.exists({ _id: guest.id })).toBeNull();
    expect(await spot(trip)).toMatchObject({ votes: 0, vibeSignals: [], userVotes: {} });
    expect((await open(trip, guest.cookie)).status).toBe(401);
  });

  it("uses the latest of several trips, and the length when there is no end date", async () => {
    const early = await makeTrip({ startDate: date(5), endDate: date(7) });
    const late = await makeTrip({ startDate: date(80), days: 10 });
    const guest = await join(early);
    await request(app)
      .post(`/api/v1/trips/invite/${late.inviteToken}/join`)
      .set("Cookie", guest.cookie)
      .send({});
    at(96);
    expect(await purgeOldGuests()).toBe(0);
    at(97);
    expect(await purgeOldGuests()).toBe(1);
  });

  it("follows a trip whose dates change", async () => {
    const trip = await makeTrip({ startDate: date(10), endDate: date(12) });
    await join(trip);
    await TripModel.updateOne({ _id: trip.id }, { startDate: date(100), endDate: date(102) });
    at(60);
    expect(await purgeOldGuests()).toBe(0);
    await TripModel.updateOne({ _id: trip.id }, { startDate: date(20), endDate: date(22) });
    expect(await purgeOldGuests()).toBe(1);
  });

  it("keeps guests of an undated trip for 90 days after its last activity", async () => {
    const trip = await makeTrip();
    const a = await join(trip, "Asha");
    const b = await join(trip, "Bela");
    at(50);
    expect((await vote(trip, a.cookie)).status).toBe(200);
    at(139);
    expect(await purgeOldGuests()).toBe(0);
    expect((await open(trip, b.cookie)).status).toBe(200);
    at(141);
    // Both go in one run: removing the first one's vote isn't trip activity.
    expect(await purgeOldGuests()).toBe(2);
  });

  it("locks a removed guest out at once and never renews them", async () => {
    const trip = await makeTrip({ startDate: date(200) });
    const guest = await join(trip);
    await vote(trip, guest.cookie);
    const { issueSession } = await import("../../server/controllers/auth.controller");
    const owner = await issueSession({ headers: {} } as any, "owner");
    const gone = await request(app)
      .delete(`/api/v1/trips/${trip.id}/collaborators/${guest.id}`)
      .set("Authorization", `Bearer ${owner}`);
    expect(gone.status).toBe(200);
    expect((await spot(trip)).votes).toBe(0);

    const before = await SessionModel.findOne({ userId: guest.id }).lean();
    for (const day of [0, 8, 31]) {
      at(day);
      const res = await open(trip, guest.cookie);
      expect([403, 404]).toContain(res.status);
      expect(cookieOf(res)).toBeUndefined();
      expect((await vote(trip, guest.cookie)).status).toBe(404);
    }
    const after = await SessionModel.findOne({ userId: guest.id }).lean();
    expect(after!.expiresAt).toEqual(before!.expiresAt);
    expect(await purgeOldGuests()).toBe(1);
  });

  it("never brings a revoked session back", async () => {
    const trip = await makeTrip({ startDate: date(200) });
    const guest = await join(trip);
    await SessionModel.updateOne({ userId: guest.id }, { revoked: true });
    at(20);
    const res = await open(trip, guest.cookie);
    expect(res.status).toBe(401);
    expect(cookieOf(res)).toBeUndefined();
    expect((await SessionModel.findOne({ userId: guest.id }).lean())!.revoked).toBe(true);
  });

  it("lets someone with a dead guest cookie open an invite and join again", async () => {
    const trip = await makeTrip({ startDate: date(200) });
    const guest = await join(trip);
    await deleteUserData(guest.id);
    const url = `/api/v1/trips/invite/${trip.inviteToken}`;
    expect((await request(app).get(url).set("Cookie", guest.cookie)).status).toBe(200);
    const again = await request(app)
      .post(`${url}/join`)
      .set("Cookie", guest.cookie)
      .send({ displayName: "Rohan", over18: true, agreed: true });
    expect(again.status).toBe(200);
    expect(again.body.user.id).not.toBe(guest.id);
    // Still a guest: the dead cookie opens nothing else.
    expect((await request(app).get("/api/v1/journal").set("Cookie", guest.cookie)).status).toBe(
      401,
    );
  });

  it("lets members back in through an expired invite, but nobody new", async () => {
    const trip = await makeTrip({ startDate: date(60) });
    const guest = await join(trip);
    at(9);
    const url = `/api/v1/trips/invite/${trip.inviteToken}/join`;
    const back = await request(app).post(url).set("Cookie", guest.cookie).send({});
    expect(back.status).toBe(200);
    expect(back.body.tripId).toBe(trip.id);
    expect(
      (await request(app).post(url).send({ displayName: "New", over18: true, agreed: true }))
        .status,
    ).toBe(410);
  });

  it("takes a deleted account's votes off every trip and leaves the others' alone", async () => {
    const key = (id: string) => Buffer.from(id).toString("base64url");
    const act = {
      id: "a1",
      title: "Fort",
      lat: 15.49,
      lon: 73.77,
      votes: 1,
      vibeSignals: ["High Vibe", "High Vibe", "Low Vibe"],
      userVotes: { [key("me@example.com")]: 1, [key("u2")]: 1, [key("u3")]: -1 },
    };
    const itinerary = [{ day: 1, dayIndex: 0, activities: [act] }];
    const joined = await makeTrip({
      itinerary,
      collaborators: [{ userId: "me@example.com", role: "editor" }],
    });
    const left = await makeTrip({ itinerary });
    await TripModel.collection.updateOne({ _id: left._id }, { $unset: { updatedAt: "" } });
    await UserModel.create({ _id: "me@example.com", firstName: "Me" } as any);

    await deleteUserData("me@example.com");
    for (const trip of [joined, left]) {
      expect(await spot(trip)).toMatchObject({
        votes: 0,
        vibeSignals: ["High Vibe", "Low Vibe"],
        userVotes: { [key("u2")]: 1, [key("u3")]: -1 },
      });
    }
    expect((await TripModel.findById(joined.id).lean())!.collaborators).toEqual([]);
  });

  it("doesn't lose a friend's vote cast while an account is being deleted", async () => {
    // The removal spots other writes by updatedAt, so the clock has to run: with
    // it frozen, a vote landing mid-removal looked like no change at all.
    vi.useRealTimers();
    const trip = await makeTrip({ startDate: date(60) });
    const a = await join(trip, "Asha");
    const b = await join(trip, "Bela");
    await vote(trip, a.cookie);

    // Bela votes after the removal has read the trip and before it saves.
    const update = TripModel.updateOne.bind(TripModel);
    let voted: any;
    const spy = vi.spyOn(TripModel, "updateOne").mockImplementation(((...args: any[]) => {
      if (voted || !args[1]?.$set?.itinerary) return (update as any)(...args);
      voted = vote(trip, b.cookie).then((r) => r);
      return voted.then(() => (update as any)(...args));
    }) as any);
    await deleteUserData(a.id);
    spy.mockRestore();

    expect((await voted).status).toBe(200);
    expect((await spot(trip)).votes).toBe(1);
  });
});
