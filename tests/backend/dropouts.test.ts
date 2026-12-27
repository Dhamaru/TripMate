/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../../server/config", async (orig) => {
  const mod: any = await orig();
  return { ...mod, config: { ...mod.config, ADMIN_SECRET: "test-admin-secret" } };
});

import request from "supertest";
import { NotificationModel, TripModel } from "@shared/schema";
import { app } from "../../server/index";
import { removeVotes } from "../../server/services/removeVotes";
import { socketService } from "../../server/services/SocketService";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";

const IN = "High Vibe";
const SKIP = "Low Vibe";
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

type Person = { id: string; auth: Record<string, string> };

describe("dropping out of a trip", () => {
  let owner: Person, ravi: Person, meera: Person;
  let trip: string;
  let token: string;

  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());

  const signUp = async (email: string): Promise<Person> => {
    const r = await request(app).post("/api/v1/auth/signup").send(createUser({ email }));
    return { id: r.body.user.id, auth: { Authorization: `Bearer ${r.body.token}` } };
  };
  const join = async (displayName: string): Promise<Person> => {
    const r = await request(app)
      .post(`/api/v1/trips/invite/${token}/join`)
      .send({ displayName, over18: true, agreed: true });
    expect(r.status).toBe(200);
    const Cookie = ([] as string[]).concat(r.headers["set-cookie"] as any).join("; ");
    return { id: r.body.user.id, auth: { Cookie } };
  };
  const vote = (who: Person, activityId: string, v: number) =>
    request(app)
      .post(`/api/v1/trips/${trip}/itinerary/vote`)
      .set(who.auth)
      .send({ dayIndex: 0, activityId, vote: v });
  const setOut = (who: Person, target: string, out: unknown) =>
    request(app)
      .put(`/api/v1/trips/${trip}/collaborators/${target}/out`)
      .set(who.auth)
      .send({ out });
  const open = async (who: Person) =>
    (await request(app).get(`/api/v1/trips/${trip}`).set(who.auth)).body;
  const spot = async (id: string) =>
    ((await TripModel.findById(trip).lean()) as any).itinerary[0].activities.find(
      (a: any) => a.id === id,
    );
  // Who dropped out or came back; joining has a note of its own.
  const notes = () =>
    NotificationModel.find({ userId: owner.id, groupKey: /^member-status:/ }).lean();
  const leave = (who: Person) =>
    request(app).delete(`/api/v1/trips/${trip}/collaborators/me`).set(who.auth);

  beforeEach(async () => {
    await clearDB();
    owner = await signUp("asha@realmail.in");
    trip = (
      await request(app)
        .post("/api/v1/trips")
        .set(owner.auth)
        .send({ ...createTrip(owner.id), itinerary })
    ).body.id;
    token = (await request(app).post(`/api/v1/trips/${trip}/invite`).set(owner.auth).send({})).body
      .inviteToken;
    ravi = await join("Ravi");
    meera = await join("Meera");
    await vote(ravi, "a1", 1);
    await vote(ravi, "a2", -1);
    await vote(meera, "a1", 1);
  });

  it("stops counting their votes but keeps them, and brings them back", async () => {
    const res = await setOut(ravi, "me", true);
    expect(res.status).toBe(200);
    expect(res.body.collaborators.find((c: any) => c.isSelf).out).toBe(true);
    let a1 = await spot("a1");
    expect(a1).toMatchObject({ votes: 1, vibeSignals: [IN] });
    expect(Object.keys(a1.userVotes)).toHaveLength(2);
    expect(await spot("a2")).toMatchObject({ votes: 0, vibeSignals: [] });
    // What they see of their own vote matches the counts, which leave it out.
    expect((await open(ravi)).itinerary[0].activities[0]).toMatchObject({ votes: 1, myVote: 0 });

    // Someone else voting meanwhile, or leaving, must not count it again.
    await vote(meera, "a2", 1);
    expect(await spot("a2")).toMatchObject({ votes: 1, vibeSignals: [IN] });
    await removeVotes(meera.id, trip);
    expect(await spot("a1")).toMatchObject({ votes: 0, vibeSignals: [] });
    await vote(meera, "a1", 1);

    expect((await setOut(ravi, "me", false)).status).toBe(200);
    a1 = await spot("a1");
    expect(a1).toMatchObject({ votes: 2, vibeSignals: [IN, IN] });
    expect(await spot("a2")).toMatchObject({ votes: -1, vibeSignals: [SKIP] });
    expect((await open(ravi)).itinerary[0].activities[0].myVote).toBe(1);
  });

  it("refuses a vote from someone who is out", async () => {
    await setOut(ravi, "me", true);
    const res = await vote(ravi, "a1", -1);
    expect(res.status).toBe(409);
    await setOut(ravi, "me", false);
    expect(await spot("a1")).toMatchObject({ votes: 2 });
  });

  it("lets people change only their own status, and the organiser anyone's but their own", async () => {
    const stranger = await signUp("stranger@realmail.in");
    expect((await setOut(ravi, meera.id, true)).status).toBe(404);
    expect((await setOut(stranger, ravi.id, true)).status).toBe(404);
    expect((await setOut(stranger, "me", true)).status).toBe(404);
    expect((await setOut(ravi, owner.id, true)).status).toBe(404);
    expect((await setOut(owner, "me", true)).status).toBe(404);
    expect((await setOut(owner, owner.id, true)).status).toBe(404);
    expect((await leave(owner)).status).toBe(404);
    expect((await setOut(ravi, "me", "yes")).status).toBe(400);
    const none = await request(app)
      .put(`/api/v1/trips/${trip}/collaborators/me/out`)
      .send({ out: true });
    expect(none.status).toBe(401);
    const before: any = await TripModel.findById(trip).lean();
    expect(before.collaborators.some((c: any) => c.out)).toBe(false);

    // Even an editor can't do it for someone else, here or by editing the trip.
    await TripModel.updateOne(
      { _id: trip, "collaborators.userId": meera.id },
      { $set: { "collaborators.$.role": "editor" } },
    );
    expect((await setOut(meera, ravi.id, true)).status).toBe(404);

    expect((await setOut(owner, ravi.id, true)).status).toBe(200);
    expect(await spot("a1")).toMatchObject({ votes: 1 });
    expect((await setOut(owner, ravi.id, false)).status).toBe(200);
    expect(await spot("a1")).toMatchObject({ votes: 2 });
  });

  it("tells the organiser once, and not about what they did themselves", async () => {
    await setOut(owner, meera.id, true);
    expect(await notes()).toEqual([]);
    await setOut(ravi, "me", true);
    await setOut(ravi, "me", true);
    expect(await notes()).toMatchObject([{ message: expect.stringContaining("Ravi"), count: 1 }]);
    // Going back and forth updates that one instead of adding more.
    await setOut(ravi, "me", false);
    await setOut(ravi, "me", true);
    await leave(ravi);
    const all = await notes();
    expect(all).toHaveLength(1);
    expect(all[0].message).toMatch(/Ravi left/);
  });

  it("sends the change to everyone in the room", async () => {
    const send = vi.spyOn(socketService, "broadcastMutation");
    await setOut(ravi, "me", true);
    expect(send).toHaveBeenCalledWith(
      trip,
      expect.objectContaining({ type: "collaborators-updated" }),
      ravi.id,
    );
    send.mockRestore();
    const seen = (await open(meera)).collaborators;
    expect(seen.map((c: any) => Boolean(c.out))).toEqual([true, false]);
    const list = await request(app).get(`/api/v1/trips/${trip}/collaborators`).set(owner.auth);
    expect(list.body.map((c: any) => Boolean(c.out))).toEqual([true, false]);
  });

  it("leaving takes their votes and access, and the link opens again once the organiser allows it", async () => {
    await setOut(ravi, "me", true);
    expect((await leave(ravi)).status).toBe(200);
    expect(Object.keys((await spot("a1")).userVotes)).toHaveLength(1);
    expect((await request(app).get(`/api/v1/trips/${trip}`).set(ravi.auth)).status).toBe(404);
    expect((await vote(ravi, "a1", 1)).status).toBe(404);

    const rejoin = () =>
      request(app).post(`/api/v1/trips/invite/${token}/join`).set(ravi.auth).send({});
    expect((await rejoin()).status).toBe(404);
    const left = `/api/v1/trips/${trip}/left`;
    const [gone] = (await request(app).get(left).set(owner.auth)).body;
    await request(app).delete(`${left}/${gone.id}`).set(owner.auth);
    expect((await rejoin()).status).toBe(200);
    const again = await open(ravi);
    expect(again.collaborators.find((c: any) => c.isSelf).out).toBeFalsy();
    expect(again.itinerary[0].activities[0].myVote).toBe(0);
    expect((await vote(ravi, "a1", 1)).status).toBe(200);
  });

  it("leaves people who are out off the invite, and their status off trip activity", async () => {
    const before: any = await TripModel.findById(trip).lean();
    await setOut(ravi, "me", true);
    const after: any = await TripModel.findById(trip).lean();
    // One millisecond: enough for a vote in flight to notice, not activity.
    expect(+after.updatedAt - +before.updatedAt).toBe(1);
    const preview = await request(app).get(`/api/v1/trips/invite/${token}`);
    expect(preview.body.memberCount).toBe(2);
    expect(preview.body.memberNames).not.toContain("Ravi");
  });

  it("never lowers the group trip count", async () => {
    const total = async () => {
      await new Promise((r) => setTimeout(r, 300));
      const r = await request(app)
        .get("/api/v1/counts/daily")
        .set("x-admin-secret", "test-admin-secret");
      return r.body.groupTripsSoFar;
    };
    expect(await total()).toBe(1);
    await setOut(ravi, "me", true);
    await setOut(meera, "me", true);
    expect(await total()).toBe(1);
    await leave(ravi);
    await leave(meera);
    expect(await total()).toBe(1);
  });

  it("keeps every vote when people drop out while others vote", async () => {
    const [o, v] = await Promise.all([setOut(ravi, "me", true), vote(meera, "a2", 1)]);
    expect([o.status, v.status]).toEqual([200, 200]);
    expect(await spot("a1")).toMatchObject({ votes: 1 });
    expect(await spot("a2")).toMatchObject({ votes: 1, vibeSignals: [IN] });
  });
});
