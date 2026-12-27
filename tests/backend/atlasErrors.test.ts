/** @vitest-environment node */
/** One bad tool call must not end the chat, and a failure must leave its reason in the log. No model is called: its replies are scripted. */
import { readFileSync } from "fs";
import http from "http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { SessionModel, TripModel, UserModel } from "@shared/schema";
import { clearDB, closeDB, connectDB } from "../helpers/db";
import { createTrip } from "../helpers/factories";

const model = vi.hoisted(() => ({ create: null as any }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: (...a: any[]) => model.create(...a) } };
  },
}));
vi.mock("../../server/AiUtilitiesService", () => ({
  AiUtilitiesService: class {
    getProactiveInsights = async () => ({ insights: [], suggestedPackingItems: [] });
    generateFallbackReply = async () => null;
    resolveCoordinates = async () => null;
  },
}));
vi.mock("../../server/config", async (orig) => {
  const mod: any = await orig();
  return { ...mod, config: { ...mod.config, GEMINI_API_KEY: "not-a-key" } };
});

import { AtlasMemoryService } from "../../server/agent/memory";
import { buildSystemPrompt } from "../../server/agent/systemPrompt";
import { config } from "../../server/config";
import { app } from "../../server/index";
import logger from "../../server/logger";

beforeAll(connectDB);
afterAll(closeDB);

const MESSAGE = "In 3rd day reduce the expense";
let tripId: string;
let token: string;
let logged: { name: string; [k: string]: any }[];
beforeEach(async () => {
  vi.restoreAllMocks();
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
  // Real trips have stops nobody gave a time.
  const day = (n: number) => ({
    day: n,
    dayIndex: n - 1,
    activities: [
      { id: `dinner${n}`, title: "Dinner", cost: 900 },
      { id: `louvre${n}`, title: "Louvre", time: "9:00 AM", cost: 1500 },
    ],
  });
  const trip = await TripModel.create({
    ...createTrip("asha", { destination: "Paris", currency: "INR", budget: 90000 } as any),
    days: 3,
    itinerary: [day(1), day(2), day(3)],
  } as any);
  tripId = String(trip._id);
  logged = [];
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(logger, level).mockImplementation(((name: string, data: any) => {
      logged.push({ name, ...data });
      return logger;
    }) as any);
  }
});

const call = (name: string, args: Record<string, unknown>) => ({
  tool_calls: [{ index: 0, id: "c1", function: { name, arguments: JSON.stringify(args) } }],
});
/** Send one message the way the app does, with these scripted replies from the model. */
async function ask(...turns: any[]) {
  model.create = async () => {
    const delta = turns.shift();
    if (delta instanceof Error) throw delta;
    return (async function* () {
      yield { choices: [{ delta, finish_reason: "stop" }] };
    })();
  };
  const res = await request(app)
    .get("/api/v1/agent/chat/stream")
    .set("Authorization", `Bearer ${token}`)
    .query({ message: MESSAGE, currentTripId: tripId });
  const events = res.text
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
  return {
    res,
    text: events.map((e) => (e.type === "token" ? e.content : "")).join(""),
    done: events.find((e) => e.type === "done"),
    error: events.find((e) => e.type === "error"),
  };
}
const entry = (name: string) => logged.find((l) => l.name === name);
const swap = (over: Record<string, unknown> = {}) =>
  call("modify_itinerary", {
    tripId,
    action: "swap_activities",
    dayIndex: 2,
    activityId: "dinner3",
    activity: { cost: 400 },
    ...over,
  });

describe("Atlas when something goes wrong", () => {
  it("changes a stop's cost on a day that has a stop without a time", async () => {
    const { done } = await ask(swap(), { content: "Press Confirm." });
    expect(done.pendingConfirmations.map((p: any) => p.summary)).toEqual([
      'Change "Dinner" on Day 3 of Paris: cost from 900 to 400?',
    ]);
    await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("Authorization", `Bearer ${token}`)
      .send({ pendingActionId: done.pendingConfirmations[0].id })
      .expect(200);
    const trip: any = await TripModel.findById(tripId).lean();
    // Stops without a time stay after the timed ones.
    expect(trip.itinerary[2].activities.map((a: any) => [a.title, a.cost])).toEqual([
      ["Louvre", 1500],
      ["Dinner", 400],
    ]);
  });

  it("keeps the chat going when Atlas gets the trip id wrong", async () => {
    const { text, done, error } = await ask(swap({ tripId: "Paris" }), { content: "Which trip?" });
    expect(error).toBeUndefined();
    expect(text).toBe("Which trip?");
    expect(done.pendingConfirmations).toEqual([]);
  });

  it("keeps the chat going when Atlas writes the change as text with a wrong trip id", async () => {
    const block = { tripId: "Paris", dayIndex: 2, activities: [{ title: "Louvre" }] };
    const { done, error } = await ask({
      content: "```json\n" + JSON.stringify(block) + "\n```",
    });
    expect(error).toBeUndefined();
    expect(done).toBeTruthy();
  });

  it("points to the change when Atlas proposes one and says nothing", async () => {
    const { text, done } = await ask(swap(), {});
    expect(done.pendingConfirmations).toHaveLength(1);
    expect(done.message ?? text).toContain("press Confirm");
  });

  it("leaves room for the model to think before it answers", async () => {
    let sent: any;
    await ask({ content: "Hi" });
    const answer = model.create;
    model.create = async (body: any) => ((sent = body), answer());
    await request(app)
      .get("/api/v1/agent/chat/stream")
      .set("Authorization", `Bearer ${token}`)
      .query({ message: MESSAGE, currentTripId: tripId });
    expect(sent.max_tokens).toBeGreaterThanOrEqual(4096);
  });

  it("leaves room to think in every call Atlas makes itself", () => {
    for (const file of ["agentLoop.ts", "tools/handlers/packingHandler.ts"]) {
      const caps = [...readFileSync(`server/agent/${file}`, "utf8").matchAll(/max_tokens: (\d+)/g)];
      expect(caps.length).toBeGreaterThan(0);
      for (const [, cap] of caps) expect(Number(cap), file).toBeGreaterThanOrEqual(2048);
    }
  });

  it("never sends an empty reply", async () => {
    const { text } = await ask({ content: "" });
    expect(text).toMatch(/another way/);
  });
});

describe("what the server logs", () => {
  it("says why a tool failed", async () => {
    await ask(swap({ activityId: "zz" }), { content: "Not found." });
    expect(entry("ATLAS_TOOL_FAILED")).toMatchObject({
      tool: "modify_itinerary",
      error: expect.stringContaining('"zz" not found'),
      requestId: expect.any(String),
    });
  });

  it("names the model's error, and ties it to the request", async () => {
    const err = Object.assign(new Error("credits used up"), { status: 402, code: "no_credit" });
    const { res, text } = await ask(err);
    expect(text).toMatch(/temporarily unavailable/);
    const requestId = res.headers["x-request-id"];
    expect(entry("ATLAS_MODEL_ERROR")).toMatchObject({
      requestId,
      status: 402,
      code: "no_credit",
      error: "credits used up",
    });
    expect(entry("ATLAS_REPLY")).toMatchObject({ requestId, outcome: "model_error" });
  });

  it("writes one line for a good reply, without what the person asked", async () => {
    await ask(call("get_trip_details", { tripId }), { content: "Which one?" });
    const lines = logged.filter((l) => l.name === "ATLAS_REPLY");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ outcome: "ok", tools: ["get_trip_details"] });
    expect(JSON.stringify(logged.filter((l) => l.name.startsWith("ATLAS")))).not.toContain(MESSAGE);
  });

  it("says when the connection dropped before the answer", async () => {
    let answer = () => {};
    model.create = () => new Promise((_, reject) => (answer = () => reject(new Error("late"))));
    const server = app.listen(0);
    try {
      const req = http.get({
        port: (server.address() as any).port,
        path: "/api/v1/agent/chat/stream?message=hello",
        headers: { Authorization: `Bearer ${token}` },
      });
      req.on("error", () => {}); // hanging up is the point
      await new Promise((r) => req.once("response", r));
      req.destroy();
      await vi.waitFor(() => expect(entry("ATLAS_REPLY")).toMatchObject({ outcome: "dropped" }));
      answer();
      await vi.waitFor(() => expect(entry("ATLAS_MODEL_ERROR")).toBeTruthy());
      await new Promise((r) => setTimeout(r, 200));
      expect(logged.filter((l) => l.name === "ATLAS_REPLY")).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  it("names a crash in our own code, before and after the reply has started", async () => {
    vi.spyOn(AtlasMemoryService, "getHistory").mockRejectedValueOnce(new Error("history broke"));
    const { error } = await ask({ content: "hi" });
    expect(error).toBeTruthy();
    expect(entry("ATLAS_STREAM_ERROR")).toMatchObject({
      error: "history broke",
      stack: expect.stringContaining("history broke"),
      requestId: expect.any(String),
    });

    vi.spyOn(TripModel, "findOne").mockRejectedValueOnce(new Error("db broke"));
    const early = await ask({ content: "hi" });
    expect(early.res.status).toBe(500);
  });
});

it("is told to ask when a change could mean more than one thing", () => {
  const prompt = buildSystemPrompt({ tripId: "t1" } as any, "2026-12-27");
  expect(prompt).toMatch(/could mean more than one stop or expense/);
  expect(prompt).toMatch(/ask one short question/);
});
