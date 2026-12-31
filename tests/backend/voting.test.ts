/** @vitest-environment node */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { NotificationModel, SessionModel, TripModel, UserModel } from "@shared/schema";
import { config } from "../../server/config";
import { app } from "../../server/index";
import { runVotingSweep } from "../../server/services/voting";
import { removeVotes } from "../../server/services/removeVotes";
import { clearDB, closeDB, connectDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";

const HOUR = 3_600_000;
const stop = (id: string, x = {}) => ({ id, title: id, time: "10:00", type: "sightseeing", ...x });

async function room(over = {}) {
  const owner = await request(app)
    .post("/api/v1/auth/signup")
    .send(createUser({ email: "voting-owner@example.com", firstName: "Asha" }));
  const auth = { Authorization: `Bearer ${owner.body.token}` };
  const made = await request(app)
    .post("/api/v1/trips")
    .set(auth)
    .send({
      ...createTrip(owner.body.user.id),
      origin: undefined,
      startDate: "2090-06-01",
      endDate: "2090-06-02",
      days: 2,
      groupSize: 2,
      currency: "INR",
      itinerary: [
        { day: 1, dayIndex: 0, activities: [stop("fort"), stop("mall")] },
        { day: 2, dayIndex: 1, activities: [stop("beach", { entryFee: 500 }), stop("museum")] },
      ],
      ...over,
    });
  const id = made.body.id;
  const inv = await request(app).post(`/api/v1/trips/${id}/invite`).set(auth).send({});
  const guests = [];
  for (const displayName of ["Ravi", "Diya"]) {
    const g = await request(app)
      .post(`/api/v1/trips/invite/${inv.body.inviteToken}/join`)
      .send({ displayName, over18: true, agreed: true });
    guests.push({ id: g.body.user.id, as: { Cookie: g.headers["set-cookie"][0] } });
  }
  const url = `/api/v1/trips/${id}`;
  const call = (as: object, method: "get" | "put" | "post", path = "", body: object = {}) =>
    request(app)
      [method](url + path)
      .set(as as any)
      .send(method === "get" ? undefined : body);
  const vote = (as: object, dayIndex: number, activityId: string, v: number) =>
    call(as, "post", "/itinerary/vote", { dayIndex, activityId, vote: v });
  const deadline = (at: number | null, as: object = auth) =>
    call(as, "put", "/voting", { closesAt: at === null ? null : new Date(at).toISOString() });
  /** Everyone's votes: fort is in, mall is skipped, beach ties, museum has none. */
  const everyoneVotes = async () => {
    const [ravi, diya] = guests;
    await vote(auth, 0, "fort", 1);
    await vote(ravi.as, 0, "fort", 1);
    await vote(diya.as, 0, "fort", -1);
    await vote(ravi.as, 0, "mall", -1);
    await vote(ravi.as, 1, "beach", 1);
    await vote(diya.as, 1, "beach", -1);
  };
  /** The deadline passes. */
  const pass = () =>
    TripModel.updateOne({ _id: id }, { $set: { "voting.closesAt": new Date(Date.now() - 1000) } });
  return {
    id,
    auth,
    ownerId: owner.body.user.id,
    guests,
    call,
    vote,
    deadline,
    everyoneVotes,
    pass,
  };
}

async function signAs(id: string) {
  await UserModel.create({ _id: id, email: id, firstName: "Friend" } as any);
  await SessionModel.create({
    sessionId: `s-${id}`,
    tokenHash: `s-${id}`,
    userId: id,
    expiresAt: new Date(Date.now() + HOUR),
    revoked: false,
  });
  const token = jwt.sign({ sub: id, sid: `s-${id}` }, config.JWT_SECRET, { algorithm: "HS256" });
  return { Authorization: `Bearer ${token}` };
}

describe("everyone voting at once", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  it("counts every vote", async () => {
    const r = await room();
    const crowd = Array.from({ length: 12 }, (_, i) => `crowd-${i}@example.com`);
    await TripModel.updateOne(
      { _id: r.id },
      { $push: { collaborators: { $each: crowd.map((userId) => ({ userId, role: "viewer" })) } } },
    );
    const tokens = await Promise.all(crowd.map(signAs));
    const answers = await Promise.all(
      tokens.map((as, i) => r.vote(as, i % 2, i % 2 ? "beach" : "fort", 1)),
    );
    expect(answers.map((a) => a.status)).toEqual(crowd.map(() => 200));
    const trip: any = await TripModel.findById(r.id).lean();
    expect(trip.itinerary[0].activities[0].votes).toBe(6);
    expect(trip.itinerary[1].activities[0].votes).toBe(6);
  });
});

const names = (t: any) => t.itinerary.map((d: any) => d.activities.map((a: any) => a.id));

describe("voting closes", () => {
  beforeAll(connectDB);
  afterAll(closeDB);
  beforeEach(clearDB);

  it("says nothing about voting on a trip without a deadline, and votes still save", async () => {
    const r = await room();
    expect((await r.vote(r.guests[0].as, 0, "fort", 1)).status).toBe(200);
    await runVotingSweep(new Date(Date.now() + 1000 * HOUR));
    const trip = (await r.call(r.auth, "get")).body;
    expect(trip).not.toHaveProperty("voting");
    expect(trip).not.toHaveProperty("timeZone");
    expect(names(trip)).toEqual([
      ["fort", "mall"],
      ["beach", "museum"],
    ]);
    expect(await NotificationModel.countDocuments({ type: "trip-reminder" })).toBe(0);
  });

  it("only lets the organiser set, move, close, reopen or decide", async () => {
    const r = await room();
    const guest = r.guests[0].as;
    expect((await r.deadline(Date.now() + HOUR, guest)).status).toBe(403);
    expect((await r.call(guest, "post", "/voting/close")).status).toBe(403);
    expect(
      (await r.call(guest, "post", "/voting/decide", { activityId: "fort", keep: false })).status,
    ).toBe(403);
    const other = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "voting-editor@example.com" }));
    await TripModel.updateOne(
      { _id: r.id },
      { $push: { collaborators: { userId: other.body.user.id, role: "editor" } } },
    );
    const editor = { Authorization: `Bearer ${other.body.token}` };
    expect((await r.deadline(Date.now() + HOUR, editor)).status).toBe(404);
    expect((await r.deadline(Date.now() - HOUR)).status).toBe(400);
    expect((await r.call(r.auth, "post", "/voting/close")).status).toBe(409);
    expect((await r.deadline(Date.now() + HOUR)).status).toBe(200);
    expect((await r.call(guest, "get")).body.voting.closesAt).toBeTruthy();
  });

  it("keeps what more people want, sets aside what more skip, and leaves the rest open", async () => {
    const r = await room();
    await r.everyoneVotes();
    await r.deadline(Date.now() + HOUR);
    await r.pass();
    expect((await r.vote(r.guests[1].as, 1, "museum", 1)).status).toBe(409);
    const { body } = await r.call(r.guests[0].as, "get");
    expect(names(body)).toEqual([["fort"], ["beach", "museum"]]);
    expect(body.voting).toMatchObject({ toDecide: ["beach", "museum"], on: false });
    expect(body.voting.skipped).toMatchObject([
      { dayIndex: 0, activity: { id: "mall", myVote: -1 } },
    ]);
    expect(body.voting).not.toHaveProperty("each");
    expect(JSON.stringify(body)).not.toMatch(/userVotes|entryFee|voting-owner/);
  });

  it("is on once the organiser has settled the ties, with one share for everyone", async () => {
    const r = await room();
    await r.everyoneVotes();
    await r.deadline(Date.now() + HOUR);
    await r.call(r.auth, "post", "/voting/close");
    await r.call(r.auth, "post", "/voting/close"); // two taps
    await r.call(r.auth, "post", "/voting/decide", { activityId: "beach", keep: true });
    await r.call(r.auth, "post", "/voting/decide", { activityId: "museum", keep: false });
    const mine = (await r.call(r.auth, "get")).body;
    const theirs = (await r.call(r.guests[0].as, "get")).body;
    expect(names(mine)).toEqual([["fort"], ["beach"]]);
    for (const t of [mine, theirs]) {
      expect(t.voting.on).toBe(true);
      expect(t.voting.each).toMatchObject({ amount: 500, currency: "INR", people: 2 });
      expect(t.voting.each.note).toMatch(/hotel/i);
      expect(t.voting.skipped.map((s: any) => s.activity.id)).toEqual(["mall", "museum"]);
    }
    expect(JSON.stringify(mine.voting)).not.toContain("reminded");
    // Changed their mind: it comes back to its own day.
    await r.call(r.auth, "post", "/voting/decide", { activityId: "mall", keep: true });
    expect(names((await r.call(r.auth, "get")).body)).toEqual([["fort", "mall"], ["beach"]]);
  });

  it("isn't on when every stop was skipped", async () => {
    const r = await room({
      itinerary: [{ day: 1, dayIndex: 0, activities: [stop("mall")] }],
    });
    await r.vote(r.guests[0].as, 0, "mall", -1);
    await r.deadline(Date.now() + HOUR);
    await r.call(r.auth, "post", "/voting/close");
    expect((await r.call(r.auth, "get")).body.voting.on).toBe(false);
  });

  it("reopens with every stop and vote back, and can go on without a deadline", async () => {
    const r = await room();
    await r.everyoneVotes();
    await r.deadline(Date.now() + HOUR);
    await r.call(r.auth, "post", "/voting/close");
    await r.deadline(Date.now() + 48 * HOUR);
    const open = (await r.call(r.guests[0].as, "get")).body;
    expect(names(open)).toEqual([
      ["fort", "mall"],
      ["beach", "museum"],
    ]);
    expect(open.itinerary[0].activities[1].myVote).toBe(-1);
    expect(open.voting).toMatchObject({ toDecide: [], skipped: [], on: false });
    expect(open.voting.closedAt).toBeUndefined();
    expect((await r.vote(r.guests[1].as, 1, "museum", 1)).status).toBe(200);
    await r.deadline(null);
    expect((await r.call(r.auth, "get")).body).not.toHaveProperty("voting");
  });

  it("puts a stop back on the last day when its own is gone", async () => {
    const r = await room();
    await r.vote(r.guests[0].as, 1, "beach", -1);
    await r.deadline(Date.now() + HOUR);
    await r.call(r.auth, "post", "/voting/close");
    await r.call(r.auth, "put", "/itinerary/trim", { days: 1 });
    await r.deadline(Date.now() + HOUR);
    expect(names((await r.call(r.auth, "get")).body)).toEqual([["fort", "mall", "beach"]]);
  });

  it("counts it once when several people open the trip at the deadline", async () => {
    const r = await room();
    await r.everyoneVotes();
    await r.deadline(Date.now() + HOUR);
    await r.pass();
    await Promise.all([r.auth, ...r.guests.map((g) => g.as)].map((as) => r.call(as, "get")));
    const saved: any = await TripModel.findById(r.id).lean();
    expect(saved.voting.skipped).toHaveLength(1);
    expect(saved.voting.toDecide).toEqual(["beach", "museum"]);
  });

  it("takes someone's votes off skipped stops too when they go", async () => {
    const r = await room();
    await r.everyoneVotes();
    await r.deadline(Date.now() + HOUR);
    await r.call(r.auth, "post", "/voting/close");
    await removeVotes(r.guests[0].id);
    const saved: any = await TripModel.findById(r.id).lean();
    expect(saved.voting.skipped[0].activity.userVotes).toEqual({});
  });

  it("can't be set by saving the trip", async () => {
    const r = await room({ voting: { closedAt: new Date(), toDecide: ["x"] } });
    await r.call(r.auth, "put", "", { notes: "hi", voting: { closedAt: new Date() } });
    expect((await r.call(r.auth, "get")).body).not.toHaveProperty("voting");
  });
});

describe("the one reminder", () => {
  beforeAll(connectDB);
  afterAll(closeDB);
  beforeEach(clearDB);
  const reminded = async () =>
    (await NotificationModel.find({ type: "trip-reminder" }).lean()).map((n) => n.userId);

  it("goes once, in the last 24 hours, to people who haven't voted and are still coming", async () => {
    const r = await room();
    const [ravi, diya] = r.guests;
    const now = Date.now();
    const closes = now + 30 * HOUR;
    await r.vote(ravi.as, 0, "fort", 1);
    await r.deadline(closes);
    await runVotingSweep(new Date(closes - 25 * HOUR));
    expect(await reminded()).toEqual([]);
    await Promise.all([1, 2].map(() => runVotingSweep(new Date(closes - 24 * HOUR))));
    expect((await reminded()).sort()).toEqual([r.ownerId, diya.id].sort());
    // Moving the deadline doesn't make it two.
    await r.deadline(closes + 10 * HOUR);
    await runVotingSweep(new Date(closes));
    expect(await reminded()).toHaveLength(2);
    // A new round does.
    await r.call(r.auth, "post", "/voting/close");
    await r.deadline(closes);
    await runVotingSweep(new Date(closes - 2 * HOUR));
    expect(await reminded()).toHaveLength(4);
  });

  it("skips someone who's out, and someone who joined a moment ago", async () => {
    const r = await room();
    const closes = Date.now() + 5 * HOUR;
    await r.deadline(closes);
    await runVotingSweep(new Date());
    expect(await reminded()).toEqual([r.ownerId]);
    await r.call(r.guests[0].as, "put", "/collaborators/me/out", { out: true });
    await runVotingSweep(new Date(closes - HOUR));
    expect((await reminded()).sort()).toEqual([r.ownerId, r.guests[1].id].sort());
  });
});
