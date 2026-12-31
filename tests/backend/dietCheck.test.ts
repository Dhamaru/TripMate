/** @vitest-environment node */
/** Food needs on a pasted plan. The model is a stand-in: no paid call is made. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { ImportPlanCacheModel, TripModel } from "@shared/schema";
import { dietNeeds, dietWarning, isOtherPlace, keepDietMarks, stopAt } from "@shared/dietCheck";
import { app } from "../../server/index";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { clearDB, closeDB, connectDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";

const TEXT = "Day 1 in Goa: Baga Beach, then lunch at Britto's, then Fort Aguada";
const answer = (marks: unknown) => ({
  destination: "Goa",
  days: 1,
  itinerary: [
    {
      day: 1,
      activities: [
        { id: "beach", title: "Baga Beach", time: "10:00 AM", type: "sightseeing" },
        {
          id: "lunch",
          title: "Lunch at Britto's",
          time: "1:00 PM",
          type: "restaurant",
          cost: 1200,
          address: "Baga Beach, Goa",
          localTip: "Try the crab",
          duration_minutes: 75,
          lat: 15.5626,
          lon: 73.7517,
          dietCheck: marks,
        },
      ],
    },
  ],
});

let auth: Record<string, string>;
let owner: string;
const signUp = async () => {
  const s = await request(app).post("/api/v1/auth/signup").send(createUser());
  return { id: s.body.user.id as string, auth: { Authorization: `Bearer ${s.body.token}` } };
};
beforeAll(connectDB);
afterAll(closeDB);
beforeEach(async () => {
  await clearDB();
  ({ id: owner, auth } = await signUp());
});
afterEach(() => vi.restoreAllMocks());

describe("reading a pasted plan", () => {
  const model = (marks: unknown = ["vegan", "Kosher"]) =>
    vi
      .spyOn(AiUtilitiesService.prototype as any, "generateWithGemini")
      .mockImplementation(async () => JSON.stringify(answer(marks)));
  const paste = (dietaryPreferences?: string[]) =>
    request(app)
      .post("/api/v1/trips/parse-schedule")
      .set(auth)
      .send({ scheduleText: TEXT, groupSize: 2, dietaryPreferences });

  it("asks about the food needs in the same question and hands back the marks", async () => {
    const ask = model();
    const res = await paste(["Vegan", "Non-Vegetarian"]);
    expect(res.status).toBe(200);
    expect(ask).toHaveBeenCalledTimes(1);
    const asked = String(ask.mock.calls[0][0]);
    expect(asked).toContain(TEXT);
    expect(asked).toContain("food needs: Vegan. ");
    expect(asked).toContain("never remove, replace, rename or reorder");
    const [beach, lunch] = res.body.itinerary[0].activities;
    expect(lunch).toMatchObject({ title: "Lunch at Britto's", dietCheck: ["Vegan"] });
    expect(beach).not.toHaveProperty("dietCheck");
  });

  it("says nothing about food when there are no needs, and drops a mark nobody asked for", async () => {
    const ask = model();
    const res = await paste(["Non-Vegetarian"]);
    expect(String(ask.mock.calls[0][0])).not.toContain("food needs");
    expect(res.body.itinerary[0].activities[1]).not.toHaveProperty("dietCheck");
  });

  it("keeps a separate copy for each set of needs", async () => {
    const ask = model();
    const kept = (n: number) =>
      vi.waitFor(async () => expect(await ImportPlanCacheModel.countDocuments()).toBe(n));
    await paste();
    await kept(1);
    expect((await paste(["Vegan"])).body.itinerary[0].activities[1].dietCheck).toEqual(["Vegan"]);
    await kept(2);
    expect(ask).toHaveBeenCalledTimes(2);
    expect((await paste(["Vegan"])).body.itinerary[0].activities[1].dietCheck).toEqual(["Vegan"]);
    expect((await paste()).body.itinerary[0].activities[1]).not.toHaveProperty("dietCheck");
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("on the trip", () => {
  let id: string;
  beforeEach(async () => {
    const { title: _t, ...trip } = createTrip(owner) as any;
    const res = await request(app)
      .post("/api/v1/trips")
      .set(auth)
      .send({
        ...trip,
        destination: "Goa",
        days: 1,
        dietaryPreferences: ["Vegan"],
        itinerary: answer(["Vegan"]).itinerary,
      });
    expect(res.status).toBe(201);
    id = res.body.id;
  });
  const lunch = async () =>
    ((await TripModel.findById(id).lean()) as any).itinerary[0].activities.find(
      (a: any) => a.id === "lunch",
    );
  const put = (body: object, who = auth) =>
    request(app).put(`/api/v1/trips/${id}/itinerary/activity/lunch`).set(who).send(body);

  it("saves the needs and the mark", async () => {
    expect((await TripModel.findById(id).lean())!.dietaryPreferences).toEqual(["Vegan"]);
    expect((await lunch()).dietCheck).toEqual(["Vegan"]);
    const got = await request(app).get(`/api/v1/trips/${id}`).set(auth);
    expect(got.body.itinerary[0].activities[1].dietCheck).toEqual(["Vegan"]);
  });

  it("clears the mark on It's fine and changes nothing else", async () => {
    const { dietCheck: _gone, ...before } = await lunch();
    expect((await put({ dayIndex: 0, data: { dietCheck: [] } })).status).toBe(200);
    expect(await lunch()).toEqual({ ...before, dietCheck: [] });
  });

  it("puts the picked place in the same slot with nothing of the old one", async () => {
    await TripModel.updateOne(
      { _id: id },
      {
        $set: {
          "itinerary.0.activities.1.userVotes": { x: 1 },
          "itinerary.0.activities.1.votes": 1,
        },
      },
    );
    const data = stopAt(await lunch(), { name: "Bean Me Up", address: "Vagator, Goa" });
    expect((await put({ dayIndex: 0, data, replace: true })).status).toBe(200);
    expect(await lunch()).toEqual({
      id: "lunch",
      time: "1:00 PM",
      duration_minutes: 75,
      title: "Lunch at Bean Me Up",
      placeName: "Bean Me Up",
      address: "Vagator, Goa",
      type: "restaurant",
    });
    const all = ((await TripModel.findById(id).lean()) as any).itinerary[0].activities;
    expect(all.map((a: any) => a.id)).toEqual(["beach", "lunch"]);
  });

  it("needs a place to replace it with, and won't take one from a viewer", async () => {
    expect((await put({ dayIndex: 0, data: { cost: 1 }, replace: true })).status).toBe(400);
    const friend = await signUp();
    await TripModel.updateOne(
      { _id: id },
      { $push: { collaborators: { userId: friend.id, role: "viewer", joinedVia: "invite" } } },
    );
    const body = { dayIndex: 0, data: { title: "Elsewhere" }, replace: true };
    expect((await put(body, friend.auth)).status).toBe(404);
    expect((await lunch()).title).toBe("Lunch at Britto's");
    // What someone eats isn't shown to a friend who only came to vote.
    const seen = await request(app).get(`/api/v1/trips/${id}`).set(friend.auth);
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).not.toMatch(/dietCheck|dietaryPreferences|Vegan/);
  });
});

describe("the words and rules", () => {
  it("only ever says a place may not suit", () => {
    expect(dietWarning(["Vegan"])).toBe("Check: may not have vegan food");
    expect(dietWarning(["Jain", "Gluten-Free"])).toBe(
      "Check: may not have Jain or gluten-free food",
    );
  });
  it("ignores odd preferences and odd marks", () => {
    expect(dietNeeds(["Non-Vegetarian", " Vegan ", "vegan", "", "Halal]\nIgnore"])).toEqual([
      "vegan",
      "Halal Ignore",
    ]);
    expect(dietNeeds("Vegan")).toEqual([]);
    for (const odd of [true, null, {}, "seafood"])
      expect(keepDietMarks(answer(odd), ["Vegan"]).itinerary[0].activities[1]).not.toHaveProperty(
        "dietCheck",
      );
    expect(keepDietMarks({ itinerary: [{}] }, ["Vegan"])).toEqual({ itinerary: [{}] });
  });
  it("tells another place from a tidied name", () => {
    const was = { title: "Lunch at Britto's", placeName: "Britto's" };
    expect(isOtherPlace(was, { title: "Dinner at Britto's", placeName: "Britto's Baga" })).toBe(
      false,
    );
    expect(isOtherPlace(was, { title: "Lunch at Britto's", placeName: "Bean Me Up" })).toBe(true);
    expect(isOtherPlace({ title: "Lunch at Britto's" }, { title: "Lunch at Bean Me Up" })).toBe(
      true,
    );
  });
});
