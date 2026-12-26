/** @vitest-environment node */
// Cancelling a draft has to stop its paid calls, not just hide its answer.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import http from "node:http";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import { config } from "../../server/config";
import { AiFallbackEventModel } from "@shared/schema";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { UsageCounterModel } from "../../server/services/billedQuota";
import { generateItinerary } from "../../server/controllers/trips.controller";
import { planTrip } from "../../server/controllers/tools.controller";

const DAYS = 2;
const itinerary = Array.from({ length: DAYS }, (_, i) => ({
  day: i + 1,
  activities: ["09:00 AM", "12:00 PM", "03:00 PM"].map((time, j) => ({
    time,
    title: `${["Alpha", "Bravo", "Cedar"][j]}${i} ${["Baug", "Mahal", "Talav"][j]}`,
    address: "Vadodara",
    type: "park",
  })),
}));

/** Every paid request, in order: "ai" or "places". */
let paid: string[];
let onPaid: (kind: string, nth: number) => void;
const slow = 30;
const ask = {
  destination: "Vadodara",
  days: DAYS,
  persons: 1,
  budget: 20000,
  currency: "INR",
  typeOfTrip: "mixed",
  travelMedium: "road",
};
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i++) await nap(10);
  expect(done()).toBe(true);
};

let keys: any;
beforeEach(() => {
  paid = [];
  onPaid = () => {};
  keys = { ai: config.GEMINI_API_KEY, places: config.GOOGLE_API_KEY };
  Object.assign(config, { GEMINI_API_KEY: "test-key", GOOGLE_API_KEY: "test-key" });
  (AiUtilitiesService as any).cache.clear();
  (AiUtilitiesService as any).inflight.clear();
  vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(1);
  vi.spyOn(UsageCounterModel, "findOneAndUpdate").mockReturnValue({
    lean: async () => ({ count: 1 }),
  } as any);
  vi.spyOn(AiFallbackEventModel, "create").mockResolvedValue({} as any);
  // Nothing leaves the machine: every request is answered here.
  vi.stubGlobal("fetch", async (input: any, init?: RequestInit) => {
    const url = String(input?.url ?? input);
    const kind = url.includes("generativelanguage")
      ? "ai"
      : url.includes("maps.googleapis.com")
        ? "places"
        : null;
    if (kind) {
      paid.push(kind);
      onPaid(kind, paid.filter((k) => k === kind).length);
    }
    await nap(slow);
    init?.signal?.throwIfAborted();
    const text = JSON.stringify({ valid: true, reasons: [], itinerary });
    const json = url.includes("/openai/")
      ? { choices: [{ message: { content: text } }] }
      : kind === "ai"
        ? { candidates: [{ content: { parts: [{ text }] } }] }
        : kind === "places"
          ? { status: "ZERO_RESULTS", results: [] }
          : [];
    return new Response(JSON.stringify(json), { headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.assign(config, { GEMINI_API_KEY: keys.ai, GOOGLE_API_KEY: keys.places });
});

const plan = (signal?: AbortSignal, more = {}) =>
  new AiUtilitiesService().planTrip({ ...ask, ...more }, signal);

describe("cancelling a draft", () => {
  it("makes several paid calls when it isn't cancelled", async () => {
    expect(((await plan()) as any).planner).toBe("main");
    expect(paid.filter((k) => k === "ai").length).toBeGreaterThan(3);
    expect(paid.filter((k) => k === "places").length).toBeGreaterThan(3);
  }, 20000);

  it.each([
    ["the first AI call", "ai", 1],
    ["the draft being checked", "ai", 3],
    ["the places being looked up", "places", 2],
  ])(
    "sends nothing more after a cancel during %s",
    async (_name, kind, nth) => {
      const stop = new AbortController();
      let sent = 0;
      onPaid = (k, n) => {
        if (k !== kind || n !== nth) return;
        stop.abort();
        sent = paid.length;
      };
      await expect(plan(stop.signal)).rejects.toThrow();
      await nap(slow * 6);
      expect(sent).toBeGreaterThan(0);
      expect(paid.length).toBe(sent);
      expect(AiFallbackEventModel.create).not.toHaveBeenCalled();
      expect((AiUtilitiesService as any).cache.size).toBe(0);
      // Asking again starts over instead of joining the stopped one.
      onPaid = () => {};
      expect(((await plan()) as any).planner).toBe("main");
    },
    20000,
  );

  it("tells the browser each step as it starts, then the plan", async () => {
    const app = express().use(express.json()).post("/", generateItinerary);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const { port } = server.address() as AddressInfo;
    const answer = await new Promise<string>((resolve, reject) => {
      const req = http.request({ port, method: "POST" }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve(text));
      });
      req.on("error", reject);
      req.setHeader("Content-Type", "application/json");
      req.end(JSON.stringify({ ...ask, stages: true }));
    });
    server.close();
    const lines = answer
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines.pop().plan.planner).toBe("main");
    const stages = lines.map((l) => l.stage);
    expect(stages.slice(0, 4)).toEqual(["costs", "research", "draft", "check"]);
    expect(stages.at(-1)).toBe("places");
  }, 20000);

  it("keeps going while someone else is waiting for the same draft", async () => {
    const [a, b] = [new AbortController(), new AbortController()];
    const first = plan(a.signal);
    const second = plan(b.signal);
    await until(() => paid.length > 0);
    a.abort();
    expect(((await second) as any).planner).toBe("main");
    await first;
    expect(AiFallbackEventModel.create).not.toHaveBeenCalled();
  }, 20000);

  it.each([
    ["planner", generateItinerary],
    ["backup", planTrip],
  ])(
    "stops when the browser drops the %s request",
    async (_name, handler) => {
      const errors = vi.fn();
      const app = express().use(express.json()).post("/", handler);
      app.use((err: any, _req: any, res: any, _next: any) => {
        errors(err);
        res.status(500).end();
      });
      const server = app.listen(0, "127.0.0.1");
      await new Promise((r) => server.once("listening", r));
      const req = http.request({
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      req.on("error", () => {}); // it's dropped on purpose
      req.end(JSON.stringify(ask));
      await until(() => paid.length > 0);
      req.destroy();
      await nap(slow * 2);
      const sent = paid.length;
      await nap(slow * 8);
      expect(paid.length).toBe(sent);
      expect(sent).toBeLessThan(4);
      expect(errors).not.toHaveBeenCalled();
      await new Promise((r) => server.close(r));
    },
    20000,
  );
});
