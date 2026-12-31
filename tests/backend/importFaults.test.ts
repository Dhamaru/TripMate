/** @vitest-environment node */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { config } from "../../server/config";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser } from "../helpers/factories";
import { tidyImportedPlan } from "../../server/services/importedPlan";
import { importedTrip, withCities } from "@/lib/importedTrip";

const TEXT = "Day 1 - Baga Beach\nDay 2 - Fort Aguada, then the flight home";
let token = "";
let calls: string[] = [];
const model = (answer: () => Response) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (u: any) => {
    const url = String(u?.url ?? u);
    if (!url.includes("generativelanguage")) throw new Error("no network");
    calls.push(url);
    return answer();
  });
const says = (plan: unknown) => () =>
  new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(plan) }] } }] }),
  );
const read = (body: object = {}) =>
  request(app)
    .post("/api/v1/trips/parse-schedule")
    .set("Authorization", `Bearer ${token}`)
    .send({ scheduleText: TEXT, groupSize: 2, currency: "INR", ...body });
const form = { scheduleText: TEXT, startDate: "", groupSize: "2", budget: "", currency: "INR" };
const save = (plan: any, f = form) =>
  request(app)
    .post("/api/v1/trips")
    .set("Authorization", `Bearer ${token}`)
    .send(JSON.parse(JSON.stringify(importedTrip(plan, f, []))));
// What the instructions ask for, nulls included, plus the usual slips.
const PLAN = {
  destination: "Goa",
  days: 2,
  startDate: null,
  notes: null,
  itinerary: [
    {
      day: 1,
      date: null,
      theme: "Beach",
      location: null,
      departureReminder: null,
      activities: [
        {
          id: null,
          time: null,
          title: "Baga Beach",
          from: null,
          to: null,
          notes: null,
          address: null,
          lat: "15.550",
          lon: "73.75",
          cost: "₹1,500",
          entryFee: null,
        },
      ],
    },
    {
      day: 2,
      date: "soon",
      activities: [{ title: "Fort Aguada", time: "10:00 AM", lat: 0, lon: 0, cost: -5 }, null],
    },
  ],
};

beforeAll(connectDB);
afterAll(closeDB);
beforeEach(async () => {
  await clearDB();
  config.GEMINI_API_KEY = "stand-in";
  calls = [];
  token = (await request(app).post("/api/v1/auth/signup").send(createUser())).body.token;
});
afterEach(() => {
  vi.restoreAllMocks();
  config.GEMINI_API_KEY = undefined as any;
});

describe("a pasted plan", () => {
  it("can be saved when the reader leaves fields empty", async () => {
    model(says(PLAN));
    const plan = await read();
    expect(plan.status).toBe(200);
    const trip = await save(plan.body);
    expect(trip.body.error).toBeUndefined();
    expect(trip.status).toBe(201);
    const [one, two] = trip.body.itinerary.map((d: any) => d.activities);
    expect(one[0]).toMatchObject({ title: "Baga Beach", lat: 15.55, lon: 73.75, cost: 1500 });
    expect(two).toHaveLength(1);
    expect([two[0].lat, two[0].lon, two[0].cost]).toEqual([undefined, undefined, undefined]);
    expect(trip.body.startDate).toBeUndefined();
  });
  it("keeps the start date the person typed, and as many days as the plan has", async () => {
    const start = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
    model(says({ ...PLAN, days: 7, startDate: "2019-05-01" }));
    const plan = await read({ startDate: start });
    const trip = await save(plan.body, { ...form, startDate: start });
    expect(String(trip.body.startDate).slice(0, 10)).toBe(start);
    expect(trip.body.days).toBe(2);
  });
  it("doesn't take a year long gone from the reader", async () => {
    model(says({ ...PLAN, startDate: "2019-05-01" }));
    expect((await save((await read()).body)).body.startDate).toBeUndefined();
  });
  it.each([
    "day 1 baga beach, day 2 fort aguada and home",
    "पहला दिन बागा बीच, दूसरा दिन फोर्ट अगुआडा",
  ])("is read without capital letters: %s", async (scheduleText) => {
    model(says(PLAN));
    expect((await read({ scheduleText })).status).toBe(200);
  });
  it.each([[429], [402]])("asks once when the day's allowance is gone (%s)", async (status) => {
    model(() => new Response("{}", { status }));
    const res = await read();
    expect(calls).toHaveLength(1);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/your text is still here/i);
  });
  it.each([
    ["1.500,00 €", 1500],
    ["₹1,500-2,000", 1500],
    ["Rs. 12.50", 12.5],
    ["1.500 €", 1500],
    ["12,50", 12.5],
    [75, 75],
  ])("reads the price %s", (cost, amount) => {
    const plan = { itinerary: [{ activities: [{ title: "x", cost }] }] };
    expect(tidyImportedPlan(plan).itinerary[0].activities[0].cost).toBe(amount);
  });
  it("through several cities is saved with its cities, every stop on its own day", async () => {
    const at = (location: string | null, title: string) => ({
      location,
      activities: [{ title, time: "10:00 AM" }],
    });
    const itinerary = [
      at("Jaipur", "Hawa Mahal"),
      at(null, "Amber Fort"),
      at("Agra", "Taj Mahal"),
      at("Delhi, India", "Red Fort"),
      at("Delhi", "Lotus Temple"),
    ];
    model(says({ ...PLAN, destination: "Rajasthan", itinerary }));
    const plan = withCities((await read()).body);
    const { status, body } = await save(plan);
    expect(status).toBe(201);
    expect(body).toMatchObject({ destination: "Jaipur", days: 5 });
    expect(body.places.map((p: any) => [p.name, p.days])).toEqual([
      ["Jaipur", 2],
      ["Agra", 1],
      ["Delhi, India", 2],
    ]);
    expect(body.itinerary.map((d: any) => d.activities[0].title)).toEqual(
      itinerary.map((d) => d.activities[0].title),
    );
  });
  it("to one city is saved as it always was", async () => {
    model(says(PLAN));
    const plan = (await read()).body;
    expect(withCities(plan)).toBe(plan);
    const { body } = await save(plan);
    expect(body.destination).toBe("Goa");
    expect(body.places).toBeUndefined();
  });
  it("says so when there's no plan in the text", async () => {
    model(says({ destination: "", itinerary: [] }));
    const res = await read();
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/one line per day/i);
  });
  it.each([
    ["Breakfast from the hotel at 9, then Baga Beach", ""],
    ["Drive from Hyderabad to Goa on day 1", "Hyderabad"],
    ["Fly from New Delhi, then Baga Beach", "New Delhi"],
  ])("finds where they set off: %s", (scheduleText, origin) => {
    expect(importedTrip(PLAN, { ...form, scheduleText }, []).origin).toBe(origin);
  });
});

it.each([429, 402])("a used-up allowance (%s) is never asked for twice", async (status) => {
  model(() => new Response("{}", { status }));
  const ai = new AiUtilitiesService("stand-in");
  expect(await ai.generateFallbackReply("hello", "Be brief.")).toBeNull();
  expect(calls).toHaveLength(1);
  calls = [];
  await expect(ai.augmentJournalEntry("A day at the beach")).rejects.toThrow(/unavailable/);
  expect(calls).toHaveLength(1);
});
