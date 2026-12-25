/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { SessionModel, TripModel, UserModel } from "@shared/schema";
import { app } from "../../server/index";
import { purgeOldGuests } from "../../server/scheduler";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";

const itinerary = [{ day: 1, dayIndex: 0, activities: [{ id: "a1", title: "Fort" }] }];
const cookieOf = (res: any): string =>
  ([] as string[])
    .concat(res.headers["set-cookie"] ?? [])
    .filter((c) => /^token=[^;]/.test(c))
    .at(-1)
    ?.split(";")[0] ?? "";

describe("a room guest creating an account", () => {
  let ownerAuth: Record<string, string>;
  let trip: string;
  let token: string;

  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());

  const form = (email = "ravi@realmail.in") => ({
    email,
    password: "Secret123!",
    firstName: "Ravi",
    lastName: "Kumar",
  });
  const signUp = (cookie: string, body: object = form()) =>
    request(app).post("/api/v1/auth/signup").set("Cookie", cookie).send(body);
  const join = async (displayName: string) => {
    const r = await request(app).post(`/api/v1/trips/invite/${token}/join`).send({ displayName });
    expect(r.status).toBe(200);
    return { id: r.body.user.id as string, cookie: cookieOf(r) };
  };
  const vote = (cookie: string, v = 1) =>
    request(app)
      .post(`/api/v1/trips/${trip}/itinerary/vote`)
      .set("Cookie", cookie)
      .send({ dayIndex: 0, activityId: "a1", vote: v });
  const setOut = (cookie: string, out: boolean) =>
    request(app)
      .put(`/api/v1/trips/${trip}/collaborators/me/out`)
      .set("Cookie", cookie)
      .send({ out });
  const open = (cookie: string) => request(app).get(`/api/v1/trips/${trip}`).set("Cookie", cookie);
  const stored = async () => (await TripModel.findById(trip).lean()) as any;

  beforeEach(async () => {
    await clearDB();
    const owner = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "asha@realmail.in" }));
    ownerAuth = { Authorization: `Bearer ${owner.body.token}` };
    trip = (
      await request(app)
        .post("/api/v1/trips")
        .set(ownerAuth)
        .send({ ...createTrip(owner.body.user.id), itinerary })
    ).body.id;
    token = (await request(app).post(`/api/v1/trips/${trip}/invite`).set(ownerAuth).send({})).body
      .inviteToken;
  });

  it("keeps their place and vote, once, under the new account", async () => {
    const guest = await join("Ravi");
    await vote(guest.cookie);
    const res = await signUp(guest.cookie);
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: "ravi@realmail.in", firstName: "Ravi" });
    expect(res.body.user.isRoomGuest).toBeFalsy();
    expect(res.body.user.isGuest).toBeFalsy();
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);

    const room = await open(cookieOf(res));
    expect(room.status).toBe(200);
    expect(room.body.itinerary[0].activities[0]).toMatchObject({ votes: 1, myVote: 1 });
    expect((await stored()).collaborators).toHaveLength(1);
    expect((await stored()).collaborators[0]).toMatchObject({
      role: "viewer",
      joinedVia: "invite",
    });
    // Still only a friend on this trip: joining the app opens nothing private.
    expect(room.body.budget).toBeUndefined();
    // Changing the vote changes that one vote.
    await vote(cookieOf(res), -1);
    expect((await stored()).itinerary[0].activities[0]).toMatchObject({ votes: -1 });
    // And the account works like any other.
    const mine = await request(app)
      .post("/api/v1/trips")
      .set("Cookie", cookieOf(res))
      .send(createTrip(guest.id));
    expect(mine.status).toBe(201);
    const signin = await request(app)
      .post("/api/v1/auth/signin")
      .send({ email: "ravi@realmail.in", password: "Secret123!" });
    expect(signin.status).toBe(200);
    expect((await open(cookieOf(signin))).status).toBe(200);
  });

  it("keeps them out if they were out, and their vote for when they're back", async () => {
    const guest = await join("Ravi");
    await vote(guest.cookie);
    await setOut(guest.cookie, true);
    const cookie = cookieOf(await signUp(guest.cookie));
    const room = (await open(cookie)).body;
    expect(room.collaborators.find((c: any) => c.isSelf).out).toBe(true);
    expect(room.itinerary[0].activities[0].votes).toBe(0);
    await setOut(cookie, false);
    expect((await open(cookie)).body.itinerary[0].activities[0]).toMatchObject({
      votes: 1,
      myVote: 1,
    });
  });

  it("ends every old guest session", async () => {
    const guest = await join("Ravi");
    const res = await signUp(guest.cookie);
    expect(cookieOf(res)).not.toBe(guest.cookie);
    expect((await open(guest.cookie)).status).toBe(401);
    expect(await SessionModel.countDocuments({ userId: guest.id, revoked: false })).toBe(1);
  });

  it("takes only the guest whose session it is", async () => {
    const ravi = await join("Ravi");
    const meera = await join("Meera");
    await vote(ravi.cookie);
    // Naming someone else's guest does nothing.
    const stranger = await request(app)
      .post("/api/v1/auth/signup")
      .send({ ...form("stranger@realmail.in"), guestId: ravi.id, _id: ravi.id, id: ravi.id });
    expect(stranger.status).toBe(201);
    expect(stranger.body.user.id).not.toBe(ravi.id);
    expect((await open(cookieOf(stranger))).status).toBe(404);
    await signUp(meera.cookie, { ...form("meera@realmail.in"), guestId: ravi.id });
    expect(await UserModel.findById(ravi.id).lean()).toMatchObject({ isRoomGuest: true });
    expect((await vote(ravi.cookie, 0)).status).toBe(200);
  });

  it("claims nothing with a signed-out or forged session", async () => {
    const guest = await join("Ravi");
    await SessionModel.updateMany({ userId: guest.id }, { revoked: true });
    const dead = await signUp(guest.cookie);
    expect(dead.body.user?.id).not.toBe(guest.id);
    const forged = await signUp(`${guest.cookie}x`, form("forged@realmail.in"));
    expect(forged.body.user?.id).not.toBe(guest.id);
    expect(await UserModel.findById(guest.id).lean()).toMatchObject({ isRoomGuest: true });
  });

  it("never signs a guest in to an account that exists, and leaves both alone", async () => {
    const guest = await join("Ravi");
    await vote(guest.cookie);
    const res = await signUp(guest.cookie, form("asha@realmail.in"));
    expect(res.status).toBe(400);
    expect(cookieOf(res)).toBe("");
    const google = "google@realmail.in";
    await UserModel.create({ _id: google, email: google, firstName: "G" } as any);
    const linked = await signUp(guest.cookie, form(google));
    expect(linked.body.user).toBeUndefined();
    expect((await UserModel.findById(google).lean())!.password).toBeUndefined();
    expect((await open(guest.cookie)).body.itinerary[0].activities[0].myVote).toBe(1);
    const signin = await request(app)
      .post("/api/v1/auth/signin")
      .set("Cookie", guest.cookie)
      .send({ email: "asha@realmail.in", password: "Password123!" });
    expect(signin.status).toBe(403);
  });

  it("lets one of two sign-ups at once win", async () => {
    const guest = await join("Ravi");
    const both = await Promise.all([
      signUp(guest.cookie, form("one@realmail.in")),
      signUp(guest.cookie, form("two@realmail.in")),
    ]);
    const won = both.filter((r) => r.body.user?.id === guest.id);
    expect(won).toHaveLength(1);
    expect((await stored()).collaborators).toHaveLength(1);
    expect(await SessionModel.countDocuments({ userId: guest.id, revoked: false })).toBe(1);
  });

  it("loses nothing if the database fails half way", async () => {
    const guest = await join("Ravi");
    await vote(guest.cookie);
    // Before the account is written: still the same guest, and they can try again.
    const write = vi.spyOn(UserModel, "findOneAndUpdate").mockRejectedValueOnce(new Error("down"));
    expect((await signUp(guest.cookie)).status).toBe(500);
    write.mockRestore();
    expect((await open(guest.cookie)).body.itinerary[0].activities[0].myVote).toBe(1);
    // After it: the account is theirs, so signing in with it gets everything back.
    const end = vi.spyOn(SessionModel, "updateMany").mockRejectedValueOnce(new Error("down"));
    expect((await signUp(guest.cookie)).status).toBe(500);
    end.mockRestore();
    expect((await open(guest.cookie)).status).toBe(401);
    const signin = await request(app)
      .post("/api/v1/auth/signin")
      .set("Cookie", guest.cookie)
      .send({ email: "ravi@realmail.in", password: "Secret123!" });
    expect(signin.status).toBe(200);
    expect((await open(cookieOf(signin))).body.itinerary[0].activities[0].myVote).toBe(1);
  });

  it("isn't swept up with old guests later", async () => {
    const guest = await join("Ravi");
    await signUp(guest.cookie);
    await UserModel.collection.updateOne({ _id: guest.id as any }, {
      $set: { createdAt: new Date(2020, 0, 1) },
    } as any);
    await TripModel.collection.updateMany({}, {
      $set: { endDate: new Date(2020, 0, 1), updatedAt: new Date(2020, 0, 1) },
    } as any);
    await purgeOldGuests();
    expect(await UserModel.exists({ _id: guest.id })).toBeTruthy();
  });
});
