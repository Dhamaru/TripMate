/** @vitest-environment node */
/** Stops: moved between days, or given another place. No model or map service is called. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { TripModel } from "@shared/schema";
import { app } from "../../server/index";
import { closeDB, connectDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";

const account = async () => {
  const s = await request(app).post("/api/v1/auth/signup").send(createUser());
  return {
    id: s.body.user.id as string,
    auth: { Authorization: `Bearer ${s.body.token}` },
  };
};
let owner: Awaited<ReturnType<typeof account>>;
let friend: typeof owner;
let id: string;

beforeAll(async () => {
  await connectDB();
  owner = await account();
  friend = await account();
});
afterAll(closeDB);
beforeEach(async () => {
  const fort = {
    id: "fort",
    title: "Fort",
    time: "09:00 AM",
    cost: 200,
    latitude: 15.49,
    longitude: 73.77,
    voters: { [owner.id]: 1 },
  };
  const t = await TripModel.create({
    ...createTrip(owner.id, { days: 3 } as any),
    collaborators: [{ userId: friend.id, role: "viewer" }],
    itinerary: [
      { dayIndex: 0, day: 1, activities: [fort, { id: "cafe", title: "Cafe" }] },
      { dayIndex: 1, day: 2, activities: [{ id: "beach", title: "Beach", time: "10:00 AM" }] },
    ],
  } as any);
  id = String(t._id);
});

const put = (who: typeof owner, activityId: string, body: object) =>
  request(app).put(`/api/v1/trips/${id}/itinerary/activity/${activityId}`).set(who.auth).send(body);
const days = async () =>
  ((await TripModel.findById(id).lean()) as any).itinerary.map((d: any) => d.activities);

describe("moving a stop to another day", () => {
  it("takes everything about it along, with any edit made at the same time", async () => {
    const res = await put(owner, "fort", { dayIndex: 0, toDayIndex: 1, data: { cost: 250 } });
    expect(res.status).toBe(200);
    const [one, two] = await days();
    expect(one.map((a: any) => a.id)).toEqual(["cafe"]);
    expect(two.map((a: any) => a.id)).toEqual(["beach", "fort"]);
    expect(two[1]).toMatchObject({
      time: "09:00 AM",
      cost: 250,
      latitude: 15.49,
      voters: { [owner.id]: 1 },
    });
  });

  it("can use a day that has nothing on it yet, but not one past the end", async () => {
    expect((await put(owner, "fort", { dayIndex: 0, toDayIndex: 2, data: {} })).status).toBe(200);
    expect((await days())[2].map((a: any) => a.id)).toEqual(["fort"]);
    expect((await put(owner, "cafe", { dayIndex: 0, toDayIndex: 3, data: {} })).status).toBe(400);
    expect((await days())[0].map((a: any) => a.id)).toEqual(["cafe"]);
  });

  it("isn't for someone who can only look, and says when the stop has gone", async () => {
    const before = await days();
    const seen = await put(friend, "fort", { dayIndex: 0, toDayIndex: 1, data: { cost: 1 } });
    expect(seen.status).toBe(404);
    const gone = await put(owner, "ghost", { dayIndex: 0, toDayIndex: 1, data: {} });
    expect(gone.status).toBe(404);
    expect(await days()).toEqual(before);
  });

  it("loses nothing when two stops move at once", async () => {
    const both = await Promise.all([
      put(owner, "fort", { dayIndex: 0, toDayIndex: 1, data: {} }),
      put(owner, "cafe", { dayIndex: 0, toDayIndex: 1, data: {} }),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const all = (await days()).flat().map((a: any) => a.id);
    expect(all.sort()).toEqual(["beach", "cafe", "fort"]);
  });
});

describe("giving a stop another place", () => {
  it.each([
    ["a new pin", { lat: 15.5, lon: 73.9 }],
    ["no pin", { lat: null, lon: null }],
  ])("with %s, forgets the old one", async (_, place) => {
    for (const toDayIndex of [undefined, 1]) {
      const from = toDayIndex === undefined ? {} : { toDayIndex };
      const res = await put(owner, "fort", { dayIndex: 0, ...from, data: place });
      expect(res.status).toBe(200);
      const fort = (await days()).flat().find((a: any) => a.id === "fort");
      expect(fort).toMatchObject(place);
      expect(fort.latitude ?? null).toBeNull();
      expect(fort.longitude ?? null).toBeNull();
      // Put the old names back for the second round.
      await TripModel.updateOne(
        { _id: id },
        { $set: { "itinerary.0.activities.0.latitude": 15.49 } },
      );
    }
  });
});
