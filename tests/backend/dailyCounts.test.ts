/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../../server/config", async (orig) => {
  const mod: any = await orig();
  return { ...mod, config: { ...mod.config, ADMIN_SECRET: "test-admin-secret" } };
});

import request from "supertest";
import { TripModel } from "@shared/schema";
import { app } from "../../server/index";
import { DailyCountModel } from "../../server/services/dailyCounts";
import { TEST_EMAIL_RE } from "../../server/utils/testAccounts";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";

const settle = () => new Promise((r) => setTimeout(r, 300));
const itinerary = [
  {
    day: 1,
    dayIndex: 0,
    activities: [
      { id: "a1", title: "Fort" },
      { id: "a2", title: "Beach" },
    ],
  },
];

describe("Daily counts", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  const signUp = async (email: string) => {
    const r = await request(app).post("/api/v1/auth/signup").send(createUser({ email }));
    return { id: r.body.user.id, auth: { Authorization: `Bearer ${r.body.token}` } };
  };
  const newTrip = async (owner: any) =>
    (
      await request(app)
        .post("/api/v1/trips")
        .set(owner.auth)
        .send({ ...createTrip(owner.id), itinerary })
    ).body.id as string;
  const invite = async (owner: any, trip: string, rotate = false) =>
    (await request(app).post(`/api/v1/trips/${trip}/invite`).set(owner.auth).send({ rotate })).body
      .inviteToken as string;
  const join = async (token: string, displayName = "Rohan") => {
    const r = await request(app)
      .post(`/api/v1/trips/invite/${token}/join`)
      .send({ displayName, over18: true, agreed: true });
    expect(r.status).toBe(200);
    return { Cookie: ([] as string[]).concat(r.headers["set-cookie"] as any).join("; ") };
  };
  const vote = (who: any, trip: string, activityId = "a1", v = 1) =>
    request(app)
      .post(`/api/v1/trips/${trip}/itinerary/vote`)
      .set(who)
      .send({ dayIndex: 0, activityId, vote: v });
  const read = async () => {
    await settle();
    const r = await request(app)
      .get("/api/v1/counts/daily")
      .set("x-admin-secret", "test-admin-secret");
    expect(r.status).toBe(200);
    return r.body;
  };

  it("counts each step, and a trip with a guest and a vote only once", async () => {
    const owner = await signUp("asha@realmail.in");
    const trip = await newTrip(owner);
    const token = await invite(owner, trip);
    await invite(owner, trip);
    const rohan = await join(token);
    await settle();
    expect((await read()).groupTripsSoFar).toBe(0);
    const before = (await TripModel.findById(trip))!.updatedAt;
    expect((await vote(rohan, trip)).status).toBe(200);
    await settle();
    expect((await vote(rohan, trip, "a2")).status).toBe(200);
    const meera = await join(token, "Meera");
    await vote(meera, trip);
    await newTrip(owner);

    const body = await read();
    expect(body.groupTripsSoFar).toBe(1);
    expect(body.days).toEqual([
      {
        day: new Date().toISOString().slice(0, 10),
        tripsCreated: 2,
        invitesShared: 1,
        guestsJoined: 2,
        firstVotes: 1,
        groupTrips: 1,
      },
    ]);
    expect((await TripModel.findById(trip))!.updatedAt).not.toEqual(before);
  });

  it("needs a vote from someone who joined by the link, not the organiser or people added by email", async () => {
    const owner = await signUp("asha@realmail.in");
    const trip = await newTrip(owner);
    const token = await invite(owner, trip);
    const added = await signUp("dev@realmail.in");
    const add = await request(app)
      .post(`/api/v1/trips/${trip}/collaborators`)
      .set(owner.auth)
      .send({ email: "dev@realmail.in", role: "viewer" });
    expect(add.status).toBeLessThan(300);
    // Opening the link too doesn't turn someone added by email into a guest.
    await request(app).post(`/api/v1/trips/invite/${token}/join`).set(added.auth).send({});
    const rohan = await join(token);

    expect((await vote(owner.auth, trip)).status).toBe(200);
    await settle();
    expect((await vote(added.auth, trip)).status).toBe(200);
    let body = await read();
    expect(body.days[0]).toMatchObject({ guestsJoined: 1, firstVotes: 1, groupTrips: 0 });

    // The guest wasn't the first to vote, and still makes it a group trip.
    expect((await vote(rohan, trip)).status).toBe(200);
    await settle();
    await vote(rohan, trip, "a2");
    body = await read();
    expect(body.days[0]).toMatchObject({ firstVotes: 1, groupTrips: 1 });
    expect(body.groupTripsSoFar).toBe(1);
  });

  it("counts a friend with an account who joined by the link, but not a vote taken back", async () => {
    const owner = await signUp("asha@realmail.in");
    const trip = await newTrip(owner);
    const token = await invite(owner, trip);
    const friend = await signUp("meera@realmail.in");
    await request(app).post(`/api/v1/trips/invite/${token}/join`).set(friend.auth).send({});
    await vote(owner.auth, trip);
    await vote(friend.auth, trip, "a1", 0);
    expect((await read()).groupTripsSoFar).toBe(0);
    await vote(friend.auth, trip);
    expect((await read()).groupTripsSoFar).toBe(1);
  });

  it("leaves out test accounts, and trips of people without an account", async () => {
    const test = await signUp("someone@example.com");
    const t1 = await newTrip(test);
    await vote(await join(await invite(test, t1)), t1);
    const g = await request(app).post("/api/v1/auth/guest").send({ over18: true, agreed: true });
    const guest = { id: g.body.user.id, auth: { Authorization: `Bearer ${g.body.token}` } };
    await newTrip(guest);
    expect(await read()).toEqual({ groupTripsSoFar: 0, days: [] });

    // A test account joining and voting on a real trip doesn't count, or use up its first vote.
    const owner = await signUp("ravi@realmail.in");
    const t2 = await newTrip(owner);
    const token = await invite(owner, t2);
    await request(app).post(`/api/v1/trips/invite/${token}/join`).set(test.auth).send({});
    expect((await vote(test.auth, t2)).status).toBe(200);
    expect((await read()).days[0]).toMatchObject({ guestsJoined: 0, firstVotes: 0, groupTrips: 0 });
    await vote(await join(token), t2);
    await vi.waitFor(async () => expect((await read()).groupTripsSoFar).toBe(1));
  });

  it("stores only numbers, and keeps its marks off the trip people see", async () => {
    const owner = await signUp("asha@realmail.in");
    const trip = await newTrip(owner);
    const guest = await join(await invite(owner, trip));
    await vote(guest, trip);
    await settle();
    for (const row of await DailyCountModel.find().lean()) {
      const { _id, ...counts } = row;
      expect(_id).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(Object.values(counts).every((v) => typeof v === "number")).toBe(true);
    }
    expect((await TripModel.findById(trip).select("+counted").lean())!.counted?.guestVoted).toBe(
      true,
    );
    for (const who of [owner.auth, guest]) {
      const seen = await request(app)
        .get(`/api/v1/trips/${trip}`)
        .set(who as any);
      expect(seen.status).toBe(200);
      expect(seen.body).not.toHaveProperty("counted");
      expect((await vote(who, trip, "a2")).body).not.toHaveProperty("counted");
    }
  });

  it("needs the admin secret", async () => {
    expect((await request(app).get("/api/v1/counts/daily")).status).toBe(401);
  });

  it("knows a test address from a real one", () => {
    for (const e of [
      "a@example.com",
      "x@tripmate.dev",
      "q@mail.test",
      "b@yopmail.com",
      "qa.run1@realmail.in",
    ])
      expect(TEST_EMAIL_RE.test(e), e).toBe(true);
    for (const e of [
      "asha@realmail.in",
      "latest@contest.com",
      "tester@protest.in",
      "qasim@realmail.in",
    ])
      expect(TEST_EMAIL_RE.test(e), e).toBe(false);
  });
});
