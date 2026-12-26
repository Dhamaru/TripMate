/** @vitest-environment node */
/** Atlas asks before it changes anything already on a trip. No model is called: its replies are scripted. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { SessionModel, TripModel, UserModel } from "@shared/schema";
import { runAgentLoop } from "../../server/agent/agentLoop";
import { config } from "../../server/config";
import { app } from "../../server/index";
import { PendingAgentActionModel } from "../../server/models/PendingAgentAction";
import { clearDB, closeDB, connectDB } from "../helpers/db";
import { createTrip } from "../helpers/factories";

vi.mock("../../server/config", async (orig) => {
  const mod: any = await orig();
  return { ...mod, config: { ...mod.config, GEMINI_API_KEY: "not-a-key" } };
});

beforeAll(connectDB);
afterAll(closeDB);

let tripId: string;
let token: string;
beforeEach(async () => {
  await clearDB();
  await UserModel.create({ _id: "asha", email: "asha@example.com", firstName: "Asha" } as any);
  await SessionModel.create({
    sessionId: "s1",
    tokenHash: "s1",
    userId: "asha",
    expiresAt: new Date(Date.now() + 3_600_000),
    revoked: false,
  });
  token = jwt.sign({ sub: "asha", sid: "s1" }, config.JWT_SECRET, { algorithm: "HS256" });
  const trip = await TripModel.create({
    ...createTrip("asha", { destination: "Goa", currency: "INR", budget: 50000 } as any),
    itinerary: [
      {
        dayIndex: 0,
        day: 1,
        activities: [
          { id: "a1", title: "Baga beach", time: "9:00 AM", cost: 200 },
          { id: "a2", title: "Fort Aguada", time: "4:00 PM" },
        ],
      },
    ],
    expenses: [{ id: "e1", amount: 500, currency: "INR", category: "Food", description: "Dinner" }],
  } as any);
  tripId = String(trip._id);
});

/** Atlas makes these tool calls, then says something. */
async function ask(...calls: [tool: string, args: Record<string, unknown>][]) {
  const turns = [
    {
      tool_calls: calls.map(([name, args], i) => ({
        index: i,
        id: `c${i}`,
        function: { name, arguments: JSON.stringify({ tripId, ...args }) },
      })),
    },
    { content: "Press Confirm if that looks right." },
  ];
  const create = vi.fn(async () => {
    const delta = turns.shift();
    return (async function* () {
      yield { choices: [{ delta }] };
    })();
  });
  return runAgentLoop(
    { message: "go", userId: "asha", context: { userId: "asha", tripId } as any },
    { openai: { chat: { completions: { create } } }, TripModel, aiService: {} } as any,
  );
}
const confirm = (id: string) =>
  request(app)
    .post("/api/v1/agent/confirm-action")
    .set("Authorization", `Bearer ${token}`)
    .send({ pendingActionId: id });
const trip = async () => (await TripModel.findById(tripId).lean()) as any;

describe("Atlas asks before editing", () => {
  it("shows every change of one question, changes nothing yet, then saves what's confirmed", async () => {
    const res = await ask(
      [
        "modify_itinerary",
        {
          action: "swap_activities",
          dayIndex: 0,
          activityId: "a1",
          activity: { time: "10:30 AM", cost: 300 },
        },
      ],
      ["manage_expense", { action: "update", expenseId: "e1", amount: 700 }],
    );
    expect(res.pendingConfirmations?.map((p) => p.summary).sort()).toEqual([
      'Change "Baga beach" on Day 1 of Goa: time from 9:00 AM to 10:30 AM, cost from 200 to 300?',
      "Change expense ₹500 Dinner on Goa: amount from ₹500 to ₹700?",
    ]);
    // No "Itinerary updated" label on something that hasn't happened.
    expect(res.toolsUsed).toEqual([]);
    let now = await trip();
    expect(now.itinerary[0].activities[0]).toMatchObject({ time: "9:00 AM", cost: 200 });
    expect(now.expenses[0].amount).toBe(500);

    for (const p of res.pendingConfirmations!) {
      const done = await confirm(p.id);
      expect(done.body).toMatchObject({ success: true });
    }
    now = await trip();
    expect(now.itinerary[0].activities[0]).toMatchObject({
      id: "a1",
      title: "Baga beach",
      time: "10:30 AM",
      cost: 300,
    });
    expect(now.expenses).toHaveLength(1);
    expect(now.expenses[0]).toMatchObject({ id: "e1", amount: 700, description: "Dinner" });
  });

  it("names what a replaced day loses and gains", async () => {
    const res = await ask([
      "modify_itinerary",
      {
        action: "replace_day",
        dayIndex: 0,
        activities: [{ title: "Old Goa churches", time: "11:00 AM" }],
      },
    ]);
    expect(res.pendingConfirmations?.[0].summary).toBe(
      "Replace all of Day 1 of Goa? Now: 9:00 AM Baga beach; 4:00 PM Fort Aguada. After: 11:00 AM Old Goa churches.",
    );
    expect((await trip()).itinerary[0].activities).toHaveLength(2);
  });

  it("moves a stop to another day whole, once confirmed", async () => {
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { "itinerary.0.activities.0.lat": 15.55, "itinerary.0.activities.0.lon": 73.75 } },
    );
    await TripModel.updateOne({ _id: tripId }, {
      $push: { itinerary: { dayIndex: 1, day: 2, activities: [] } },
    } as any);
    const res = await ask([
      "modify_itinerary",
      { action: "move_activity", dayIndex: 0, activityId: "a1", toDayIndex: 1 },
    ]);
    expect(res.pendingConfirmations?.[0].summary).toBe(
      'Move "Baga beach" from Day 1 to Day 2 of Goa?',
    );
    expect((await trip()).itinerary[1].activities).toEqual([]);
    expect((await confirm(res.pendingConfirmations![0].id)).body).toMatchObject({ success: true });
    const { itinerary } = await trip();
    expect(itinerary[0].activities.map((a: any) => a.id)).toEqual(["a2"]);
    expect(itinerary[1].activities[0]).toMatchObject({
      id: "a1",
      title: "Baga beach",
      time: "9:00 AM",
      cost: 200,
      lat: 15.55,
      lon: 73.75,
    });
  });

  it("saves a new location where the map looks for it", async () => {
    const res = await ask([
      "modify_itinerary",
      {
        action: "swap_activities",
        dayIndex: 0,
        activityId: "a2",
        activity: { latitude: 15.4925, longitude: 73.7737 },
      },
    ]);
    await confirm(res.pendingConfirmations![0].id);
    expect((await trip()).itinerary[0].activities[1]).toMatchObject({
      title: "Fort Aguada",
      lat: 15.4925,
      lon: 73.7737,
    });
  });

  // Seen with the real model: changing one price by rewriting the day wiped another stop's ticket.
  it("keeps what Atlas leaves out of a day, and shows a price it changes", async () => {
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { "itinerary.0.activities.1.entryFee": 50, "itinerary.0.activities.1.lat": 15.49 } },
    );
    const res = await ask([
      "modify_itinerary",
      {
        action: "replace_day",
        dayIndex: 0,
        activities: [
          { id: "a1", title: "Baga beach", time: "9:00 AM", cost: 120 },
          { title: "Fort Aguada", time: "4:00 PM" },
        ],
      },
    ]);
    expect(res.pendingConfirmations?.[0].summary).toBe(
      "Replace all of Day 1 of Goa? Now: 9:00 AM Baga beach; 4:00 PM Fort Aguada. After: 9:00 AM Baga beach; 4:00 PM Fort Aguada. Changed: Baga beach, cost from 200 to 120.",
    );
    await confirm(res.pendingConfirmations![0].id);
    expect((await trip()).itinerary[0].activities).toMatchObject([
      { id: "a1", cost: 120 },
      { id: "a2", entryFee: 50, lat: 15.49 },
    ]);
  });

  it("doesn't keep the old place's price or pin when another place goes there", async () => {
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { "itinerary.0.activities.0.lat": 15.55, "itinerary.0.activities.0.entryFee": 30 } },
    );
    const res = await ask([
      "modify_itinerary",
      {
        action: "swap_activities",
        dayIndex: 0,
        activityId: "a1",
        activity: { title: "Goa State Museum", entryFee: 20 },
      },
    ]);
    expect(res.pendingConfirmations?.[0].summary).toBe(
      'Change "Baga beach" on Day 1 of Goa: name from Baga beach to Goa State Museum, ticket from 30 to 20, cost from 200 to nothing?',
    );
    await confirm(res.pendingConfirmations![0].id);
    const stop = (await trip()).itinerary[0].activities[0];
    expect(stop).toMatchObject({ id: "a1", title: "Goa State Museum", time: "9:00 AM" });
    expect(stop.lat).toBeUndefined();
    expect(stop.cost).toBeUndefined();
  });

  it("counts a ticket once and writes times like the rest of the app", async () => {
    await ask([
      "modify_itinerary",
      {
        action: "add_activity",
        dayIndex: 0,
        activity: { title: "Museum", time: "13:00", cost: 14, entryFee: 14 },
      },
    ]);
    const added = (await trip()).itinerary[0].activities.find((a: any) => a.title === "Museum");
    expect(added).toMatchObject({ time: "1:00 PM", cost: 0, entryFee: 14 });
  });

  it("names the stop it changed or removed, never its id", async () => {
    const res = await ask(
      [
        "modify_itinerary",
        { action: "swap_activities", dayIndex: 0, activityId: "a1", activity: { cost: 1 } },
      ],
      ["modify_itinerary", { action: "remove_activity", dayIndex: 0, activityId: "a2" }],
    );
    const said = [];
    for (const p of res.pendingConfirmations!) said.push((await confirm(p.id)).body.data.message);
    expect(said.sort()).toEqual([
      'Changed "Baga beach" on Day 1.',
      'Removed "Fort Aguada" from Day 1.',
    ]);
  });

  it("asks once when Atlas repeats itself", async () => {
    const same: [string, Record<string, unknown>] = [
      "manage_expense",
      { action: "update", expenseId: "e1", amount: 700 },
    ];
    expect((await ask(same, same)).pendingConfirmations).toHaveLength(1);
  });

  it.each([
    [
      "a stop that isn't there",
      "modify_itinerary",
      { action: "swap_activities", dayIndex: 0, activityId: "zz", activity: { time: "1:00 PM" } },
    ],
    [
      "a day that isn't there",
      "modify_itinerary",
      { action: "replace_day", dayIndex: 9, activities: [] },
    ],
    [
      "an expense that isn't there",
      "manage_expense",
      { action: "update", expenseId: "zz", amount: 1 },
    ],
  ])("never asks about %s", async (_what, tool, args) => {
    expect((await ask([tool, args])).pendingConfirmations).toEqual([]);
    expect(await PendingAgentActionModel.countDocuments()).toBe(0);
  });

  it("still adds a new stop or expense straight away", async () => {
    const stop = await ask([
      "modify_itinerary",
      { action: "add_activity", dayIndex: 0, activity: { title: "Tea", time: "6:00 PM" } },
    ]);
    const cost = await ask([
      "manage_expense",
      { action: "add", amount: 90, currency: "INR", category: "Food" },
    ]);
    expect([stop, cost].map((r) => r.pendingConfirmations)).toEqual([[], []]);
    expect((await trip()).itinerary[0].activities).toHaveLength(3);
    expect((await trip()).expenses).toHaveLength(2);
  });
});
