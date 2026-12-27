/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import express from "express";
import request from "supertest";
import { googleCallback } from "../../server/controllers/auth.controller";
import { io as connect } from "socket.io-client";
import { PushSubscriptionModel, SessionModel, TripModel, UserModel } from "@shared/schema";
import { app } from "../../server/index";
import { socketService } from "../../server/services/SocketService";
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
    over18: true,
    agreed: true,
  });
  const signUp = (cookie: string, body: object = form()) =>
    request(app).post("/api/v1/auth/signup").set("Cookie", cookie).send(body);
  const join = async (displayName: string) => {
    const r = await request(app)
      .post(`/api/v1/trips/invite/${token}/join`)
      .send({ displayName, over18: true, agreed: true });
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

  const makeAccount = async (email = "ravi@realmail.in") => {
    const r = await request(app).post("/api/v1/auth/signup").send(form(email));
    return { id: r.body.user.id as string, cookie: cookieOf(r) };
  };
  const logIn = (cookie: string, password = "Secret123!") =>
    request(app)
      .post("/api/v1/auth/signin")
      .set("Cookie", cookie)
      .send({ email: "ravi@realmail.in", password });
  const profile = (cookie: string) =>
    request(app).get("/api/v1/auth/profile").set("Cookie", cookie);
  const leave = (cookie: string) =>
    request(app).delete(`/api/v1/trips/${trip}/collaborators/me`).set("Cookie", cookie);

  it("moves their place and vote to the account they log in to", async () => {
    const account = await makeAccount();
    const guest = await join("Ravi");
    await vote(guest.cookie);
    const endpoint = "https://push.test/ravi";
    await PushSubscriptionModel.create({
      userId: guest.id,
      endpoint,
      keys: { p256dh: "k", auth: "a" },
    });
    const res = await logIn(guest.cookie);
    expect((await PushSubscriptionModel.findOne({ endpoint }))?.userId).toBe(account.id);
    expect(res.status).toBe(200);
    const now = await stored();
    expect(now.collaborators).toHaveLength(1);
    expect(now.collaborators[0]).toMatchObject({
      userId: account.id,
      role: "viewer",
      joinedVia: "invite",
    });
    const room = await open(cookieOf(res));
    expect(room.body.itinerary[0].activities[0]).toMatchObject({ votes: 1, myVote: 1 });
    // The guest is over: the old cookie opens nothing.
    expect((await open(guest.cookie)).status).toBe(401);
  });

  it("moves them when they come back from Google too", async () => {
    const account = await makeAccount();
    const guest = await join("Ravi");
    await vote(guest.cookie);
    const back = express().get(
      "/back",
      (req, res, next) => {
        (req as any).user = { _id: account.id };
        res.locals.guestId = guest.id;
        next();
      },
      googleCallback,
    );
    const res = await request(back).get("/back");
    expect(res.headers.location).toMatch(/\/app\/home$/);
    expect((await stored()).collaborators.map((c: any) => c.userId)).toEqual([account.id]);
    expect((await open(guest.cookie)).status).toBe(401);
  });

  it("keeps the account's own vote when it was already on the trip", async () => {
    const account = await makeAccount();
    await request(app)
      .post(`/api/v1/trips/invite/${token}/join`)
      .set("Cookie", account.cookie)
      .send({});
    await vote(account.cookie, -1);
    const guest = await join("Ravi");
    await vote(guest.cookie, 1);
    expect((await logIn(guest.cookie)).status).toBe(200);
    const now = await stored();
    expect(now.collaborators.map((c: any) => c.userId)).toEqual([account.id]);
    expect(now.itinerary[0].activities[0]).toMatchObject({ votes: -1 });
    expect(Object.keys(now.itinerary[0].activities[0].userVotes)).toHaveLength(1);
  });

  it("changes nothing on a wrong password, and still counts someone who's out as out", async () => {
    await makeAccount();
    const guest = await join("Ravi");
    await vote(guest.cookie);
    expect((await logIn(guest.cookie, "Wrong123!")).status).toBe(401);
    expect((await stored()).collaborators[0].userId).toBe(guest.id);
    await setOut(guest.cookie, true);
    await logIn(guest.cookie);
    expect((await stored()).collaborators[0].out).toBe(true);
    expect((await stored()).itinerary[0].activities[0].votes).toBe(0);
  });

  it("ends the visit once they're on no trip, and not before", async () => {
    const guest = await join("Ravi");
    expect((await profile(guest.cookie)).status).toBe(200);
    expect((await leave(guest.cookie)).status).toBe(200);
    const res = await profile(guest.cookie);
    expect(res.status).toBe(401);
    expect(String(res.headers["set-cookie"])).toMatch(/token=;/);
    // The same browser can join again with a name.
    expect((await join("Ravi again")).id).not.toBe(guest.id);
  });

  it("ends it for someone the organiser removed too", async () => {
    const guest = await join("Ravi");
    await request(app).delete(`/api/v1/trips/${trip}/collaborators/${guest.id}`).set(ownerAuth);
    expect((await profile(guest.cookie)).status).toBe(401);
    // An account on no trip is still an account.
    expect((await profile((await makeAccount()).cookie)).status).toBe(200);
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

  it("never takes over an account that exists by signing up, and leaves both alone", async () => {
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
    // Or while checking whether they're still a guest: nothing off the list opens up.
    const look = vi.spyOn(UserModel, "exists").mockRejectedValueOnce(new Error("down"));
    const journal = () => request(app).get("/api/v1/journal").set("Cookie", guest.cookie);
    expect((await journal()).status).toBe(500);
    look.mockRestore();
    // After it: they get their account, and the old guest cookie is dead even unrevoked.
    const end = vi.spyOn(SessionModel, "updateMany").mockRejectedValueOnce(new Error("down"));
    const done = await signUp(guest.cookie);
    end.mockRestore();
    expect(done.status).toBe(201);
    expect((await open(cookieOf(done))).body.itinerary[0].activities[0].myVote).toBe(1);
    expect(await SessionModel.countDocuments({ userId: guest.id, revoked: false })).toBe(2);
    expect((await open(guest.cookie)).status).toBe(401);
    // Live updates refuse it too.
    const server = http.createServer();
    socketService.init(server);
    await new Promise<void>((r) => server.listen(0, () => r()));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const live = (cookie: string) =>
      new Promise<string>((resolve) => {
        const s = connect(url, {
          auth: { token: cookie.replace("token=", "") },
          transports: ["websocket"],
          reconnection: false,
        });
        const end = (what: string) => (s.disconnect(), resolve(what));
        s.once("connect", () => end("in"));
        s.once("connect_error", (e) => end(e.message));
      });
    expect(await live(guest.cookie)).toBe("UNAUTHORIZED");
    expect(await live(cookieOf(done))).toBe("in");
    server.close();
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
