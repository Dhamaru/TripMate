/** @vitest-environment node */
/** One bad tool call must not end the chat, and a failure must leave its reason in the log. No model is called: its replies are scripted. */
import { readFileSync } from "fs";
import http from "http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { PackingListModel, SessionModel, TripModel, UserModel } from "@shared/schema";
import { clearDB, closeDB, connectDB } from "../helpers/db";
import { createTrip } from "../helpers/factories";

const model = vi.hoisted(() => ({ create: null as any, plain: null as any }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: (...a: any[]) => model.create(...a) } };
  },
}));
vi.mock("../../server/AiUtilitiesService", () => ({
  AiUtilitiesService: class {
    getProactiveInsights = async () => ({ insights: [], suggestedPackingItems: [] });
    generateFallbackReply = (...a: any[]) => model.plain(...a);
    resolveCoordinates = async () => null;
  },
}));
vi.mock("../../server/config", async (orig) => {
  const mod: any = await orig();
  return { ...mod, config: { ...mod.config, GEMINI_API_KEY: "not-a-key" } };
});

import { runAgentLoop } from "../../server/agent/agentLoop";
import { AtlasMemoryService } from "../../server/agent/memory";
import { buildSystemPrompt } from "../../server/agent/systemPrompt";
import { TRIPMATE_TOOLS } from "../../server/agent/tools/definitions";
import { toolSchemas } from "../../server/agent/tools/toolSchemas";
import { config } from "../../server/config";
import * as notifications from "../../server/notifications";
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
  model.plain = vi.fn(async () => null);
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
  model.create = vi.fn(async () => {
    const delta = turns.shift();
    if (delta instanceof Error) throw delta;
    return (async function* () {
      for (const part of Array.isArray(delta) ? delta : [delta]) {
        if (part instanceof Error) throw part;
        yield { choices: [{ delta: part, finish_reason: "stop" }] };
      }
    })();
  });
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
    // As the chat shows it.
    text: events.reduce(
      (t, e) => (e.type === "token" ? t + e.content : e.type === "reset" ? e.content : t),
      "",
    ),
    done: events.find((e) => e.type === "done"),
    error: events.find((e) => e.type === "error"),
  };
}
const press = (pendingActionId: string, what = "confirm") =>
  request(app)
    .post(`/api/v1/agent/${what}-action`)
    .set("Authorization", `Bearer ${token}`)
    .send({ pendingActionId });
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
  it("asks before it changes a stop's price, then saves it", async () => {
    const { done, text } = await ask(swap(), { content: "Dinner would be ₹400." });
    expect(text).toBe("Dinner would be ₹400.");
    expect(done.undo).toBeUndefined();
    expect(done.pendingConfirmations[0].summary).toBe(
      'Change "Dinner" on Day 3: price from ₹900 to ₹400, on your Paris trip?',
    );
    const costs = async () =>
      ((await TripModel.findById(tripId).lean()) as any).itinerary[2].activities.map((a: any) => [
        a.title,
        a.cost,
      ]);
    expect(await costs()).toEqual([
      ["Dinner", 900],
      ["Louvre", 1500],
    ]);
    expect((await press(done.pendingConfirmations[0].id)).body.success).toBe(true);
    expect(await costs()).toEqual([
      ["Dinner", 400],
      ["Louvre", 1500],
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
    const { text, done } = await ask(swap({ action: "remove_activity", activity: undefined }), {});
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

describe("how much Atlas asks of the model", () => {
  const spent = (status: number) => Object.assign(new Error("used up"), { status });
  const long = () =>
    AtlasMemoryService.addMessages(
      tripId,
      "asha",
      Array.from({ length: 12 }, (_, i) => ({
        role: i % 2 ? ("assistant" as const) : ("user" as const),
        content: "x".repeat(1600),
      })),
    );

  it.each([429, 402])(
    "asks once when the allowance is gone (%s), however long the chat",
    async (n) => {
      expect((await ask(spent(n))).text).toMatch(/temporarily unavailable/);
      expect(model.create).toHaveBeenCalledTimes(1);
      await long();
      expect((await ask(spent(n), { content: "no" })).text).toMatch(/temporarily unavailable/);
      expect(model.create).toHaveBeenCalledTimes(1);
      expect(model.plain).not.toHaveBeenCalled();
    },
  );

  it("knows the open trip without looking it up", async () => {
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { groupSize: "4", collaborators: [{ userId: "ravi", role: "viewer" }] } },
    );
    await ask({ content: "Four of you, for three days." });
    const { messages } = model.create.mock.calls[0][0];
    for (const fact of ["Destination: Paris", "Duration: 3 days", "90000 INR", "People going: 4"])
      expect(messages[0].content).toContain(fact);
    expect(messages[0].content).not.toMatch(/Destination: Unknown|Budget: Not set/);
  });

  it("tries again when the connection fails", async () => {
    const { text } = await ask(new Error("Connection error."), { content: "Here I am." });
    expect(text).toBe("Here I am.");
  });
});

describe("a model that stops answering", () => {
  const until = (signal: AbortSignal) =>
    new Promise<never>((_, no) =>
      signal.addEventListener("abort", () => no(new Error("Request was aborted."))),
    );
  it.each([
    ["before its first word", async (_: any, o: any) => until(o.signal)],
    [
      "halfway",
      async (_: any, o: any) =>
        (async function* () {
          yield { choices: [{ delta: { content: "One moment" } }] };
          // The real client ends an aborted stream without an error.
          await until(o.signal).catch(() => {});
        })(),
    ],
  ])("is given up on before the chat gives up on us (%s)", async (_, create) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const made = vi.fn(create);
      const plain = vi.fn(async () => "never asked for");
      const answer = runAgentLoop({ message: "hi", userId: "asha", context: { userId: "asha" } }, {
        openai: { chat: { completions: { create: made } } },
        aiService: { generateFallbackReply: plain },
      } as any);
      await vi.waitFor(() => expect(made).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(41_000);
      expect((await answer).message).toMatch(/temporarily unavailable/);
      expect(made).toHaveBeenCalledTimes(1);
      expect(plain).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what reaches the chat", () => {
  it("starts an answer again when it was cut off, instead of repeating it", async () => {
    const cut = [{ content: "Day 1 starts at " }, new Error("terminated")];
    const { text } = await ask(cut, { content: "Day 1 starts at the Louvre." });
    expect(text).toBe("Day 1 starts at the Louvre.");
  });

  it("keeps what it says before and after looking something up apart", async () => {
    const { text } = await ask(
      [{ content: "Let me check your trip." }, call("get_trip_details", {})],
      { content: "Dinner has no time yet." },
    );
    expect(text).toBe("Let me check your trip.\n\nDinner has no time yet.");
  });

  it.each([
    [["Here you go: ", '{"hotels":[{"name":"Ritz"}]}'], /^I didn't get that/],
    [["Try the Ritz. [", '{"name":"Ritz"}] It has a view.'], /^Try the Ritz\.\s+It has a view\.$/],
    [["Try {", '"name": "Ri'], /^Try$/],
    [['Times: [["Louvre","9"],["Orsay","10"]] and ', "done."], /^Times:\s+and done\.$/],
    [["Pick [1,", '{"a":2}] now'], /^Pick\s+now$/],
    [["Hours: ", `{"L'Orangerie":"9 AM"} as of today`], /^Hours:\s+as of today$/],
    [["Open [9, 17) each day. Book first."], /^Open \[9, 17\) each day\. Book first\.$/],
    [["See {'name': 'Ritz'} there"], /^See\s+there$/],
    [
      ['The sign says ["Closed"] today, days [1, 2].'],
      /^The sign says \["Closed"\] today, days \[1, 2\]\.$/,
    ],
    [
      ["Open 9 to 5 [closed Mondays] {ask first}."],
      /^Open 9 to 5 \[closed Mondays\] \{ask first\}\.$/,
    ],
  ])("shows no data in the middle of a reply: %j", async (parts, shown) => {
    const { text } = await ask(parts.map((content) => ({ content })));
    expect(text).toMatch(shown);
  });

  it("loses nothing when a piece ends in a bracket before a lookup", async () => {
    const { text } = await ask(
      [{ content: "I'll read [" }, { content: "your plan] now." }, call("get_trip_details", {})],
      { content: "Done." },
    );
    expect(text).toBe("I'll read [your plan] now.\n\nDone.");
  });

  it("says so when it gives up after it had started to answer", async () => {
    const cut = () => [{ content: "Day 1" }, new Error("terminated")];
    const used = Object.assign(new Error("quota"), { status: 429 });
    for (const turns of [
      [cut(), cut(), cut(), cut(), cut(), cut()],
      [[{ content: "Let me see." }, call("get_trip_details", {})], used],
    ]) {
      const { text } = await ask(...turns);
      expect(text).toMatch(
        /Atlas is temporarily unavailable\. Please try again in a few minutes\.$/,
      );
      expect(text).not.toContain("Day 1");
    }
  }, 15_000);

  it("asks once when the allowance runs out inside a tool", async () => {
    const used = Object.assign(new Error("quota"), { status: 429 });
    const { text } = await ask(
      call("generate_packing_list", { destination: "Paris", days: 3, travelStyle: "mid" }),
      used,
      { content: "never asked" },
    );
    expect(model.create).toHaveBeenCalledTimes(2);
    expect(model.plain).not.toHaveBeenCalled();
    expect(text).toMatch(/temporarily unavailable/);
  });

  it("shows no data in the plain reply either", async () => {
    model.plain = async () => 'Two ideas:\n- Louvre\n{"places":[1]}';
    const { text } = await ask(Object.assign(new Error("bad request"), { status: 400 }));
    expect(text).toBe("Two ideas:\n- Louvre");
  });
});

describe("changes that could be made twice, or lost", () => {
  const add = () =>
    call("modify_itinerary", {
      changes: [
        { action: "add_activity", dayIndex: 0, activity: { title: "Orsay", time: "3 PM" } },
      ],
    });
  const bin = call("modify_itinerary", {
    changes: [{ action: "remove_activity", dayIndex: 0, activityId: "louvre1" }],
  });
  const stops = async () =>
    ((await TripModel.findById(tripId).lean()) as any).itinerary.map((d: any) =>
      d.activities.map((a: any) => a.title),
    );

  it("saves nothing once the person has gone", async () => {
    let step = 0;
    let started = () => {};
    const waiting = new Promise<void>((done) => (started = done));
    let answer = () => {};
    model.create = vi.fn(async () => {
      if (++step === 2) {
        started();
        await new Promise<void>((done) => (answer = done));
      }
      const delta = step === 1 ? add() : { content: "Added." };
      return (async function* () {
        yield { choices: [{ delta }] };
      })();
    });
    const server = app.listen(0);
    try {
      const req = http.get({
        port: (server.address() as any).port,
        path: `/api/v1/agent/chat/stream?message=hello&currentTripId=${tripId}`,
        headers: { Authorization: `Bearer ${token}` },
      });
      req.on("error", () => {});
      await waiting;
      req.destroy();
      await vi.waitFor(() => expect(entry("ATLAS_REPLY")).toMatchObject({ outcome: "dropped" }));
      answer();
      await new Promise((r) => setTimeout(r, 300));
      expect(await stops()).toEqual(Array(3).fill(["Dinner", "Louvre"]));
      expect(model.create).toHaveBeenCalledTimes(2);
      expect(model.plain).not.toHaveBeenCalled();
      expect(logged.filter((l) => l.name === "ATLAS_REPLY")).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  it("leaves one card when the same change is asked for twice, and tells Atlas what was pressed", async () => {
    const [first, second] = [await ask(bin, {}), await ask(bin, {})].map(
      (r) => r.done.pendingConfirmations[0].id,
    );
    expect((await press(first)).status).toBe(404);
    expect((await press(second)).body.success).toBe(true);
    expect((await stops())[0]).toEqual(["Dinner"]);
    await ask({ content: "Yes, it's gone." });
    const heard = JSON.stringify(model.create.mock.calls[0][0].messages);
    expect(heard).toContain("Confirmed and saved: ");

    const { done } = await ask(swap(), {});
    await press(done.pendingConfirmations[0].id, "reject");
    await ask({ content: "All right." });
    expect(JSON.stringify(model.create.mock.calls[0][0].messages)).toContain(
      "Declined, so not changed: ",
    );
  });

  it("keeps a different card that's still waiting", async () => {
    const { done } = await ask(bin, {});
    await ask(swap(), {});
    expect((await press(done.pendingConfirmations[0].id)).body.success).toBe(true);
  });

  it("won't replace a plan with fewer days than the trip has", async () => {
    const day = { activities: [{ title: "Orsay" }] };
    const finalize = (...itinerary: object[]) => call("finalize_trip_plan", { itinerary });
    for (const plan of [
      [day],
      [
        { day: 1, ...day },
        { day: 3, ...day },
        { day: 3, ...day },
      ],
    ]) {
      const { done } = await ask(finalize(...plan), { content: "That's one day." });
      expect(done.pendingConfirmations).toEqual([]);
    }
    const { done } = await ask(
      finalize(
        { day: 2, activities: [{ title: "Seine" }] },
        { day: 1, ...day },
        { day: 3, ...day },
      ),
      {},
    );
    expect(done.pendingConfirmations[0].summary).toBe(
      "Finalize the 3-day itinerary for Paris? These stops would go: Dinner, Louvre, Dinner and 3 more.",
    );
    // Moved to another day, a stop keeps its price; a new ticket price is named.
    const moved = await ask(
      finalize(
        { activities: [{ title: "Louvre", entryFee: 90 }] },
        { activities: [{ title: "Dinner" }, { title: "Louvre" }, { title: "Dinner" }] },
        { activities: [{ title: "Dinner" }, { title: "Louvre" }] },
      ),
      {},
    );
    expect(moved.done.pendingConfirmations[0].summary).toBe(
      "Finalize the 3-day itinerary for Paris? These prices would change: Louvre ticket from none to ₹90.",
    );
    const same = await ask(
      finalize(
        { activities: [{ title: "Dinner", cost: 400 }, { title: "Louvre" }] },
        { activities: [{ title: "Louvre" }] },
        { activities: [{ title: "Louvre" }] },
      ),
      {},
    );
    const card = same.done.pendingConfirmations[0];
    expect(card.summary).toBe(
      "Finalize the 3-day itinerary for Paris? These stops would go: Dinner, Dinner. These prices would change: Dinner from ₹900 to ₹400.",
    );
    // A friend changes the plan before the card is pressed.
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { "itinerary.2.activities.0.time": "8 PM" } },
    );
    expect((await press(card.id)).body).toMatchObject({
      success: false,
      error: expect.stringContaining("has changed"),
    });
    await TripModel.updateOne({ _id: tripId }, { $unset: { "itinerary.2.activities.0.time": 1 } });
    expect((await press(done.pendingConfirmations[0].id)).body.success).toBe(true);
    expect(await stops()).toEqual([["Orsay"], ["Seine"], ["Orsay"]]);
  });

  it("stops a lookup nobody is waiting for, and saves nothing from it", async () => {
    const gone = new AbortController();
    let listAsked = () => {};
    const asked = new Promise<void>((done) => (listAsked = done));
    let answer: (v: unknown) => void = () => {};
    model.create = vi.fn(async (body: any) => {
      if (!body.stream) {
        listAsked();
        return new Promise((done) => (answer = done));
      }
      const delta = call("generate_packing_list", {
        destination: "Paris",
        days: 3,
        travelStyle: "mid",
      });
      return (async function* () {
        yield { choices: [{ delta }] };
      })();
    });
    const openai = { chat: { completions: { create: (b: any) => model.create(b) } } };
    const run = runAgentLoop(
      {
        message: MESSAGE,
        userId: "asha",
        context: { userId: "asha", tripId },
        signal: gone.signal,
      } as any,
      { openai, aiService: {} } as any,
    );
    await asked;
    gone.abort();
    expect((await run).outcome).toBe("dropped");
    answer({ choices: [{ message: { content: '{"clothing":["Hat"]}' } }] });
    await new Promise((r) => setTimeout(r, 100));
    expect(await PackingListModel.countDocuments()).toBe(0);
  });

  it("leaves one card for the same thing to unpack", async () => {
    await PackingListModel.create({
      userId: "asha",
      tripId,
      name: "Packing List",
      items: [{ name: "Hat" }, { name: "Hat" }],
    } as any);
    const unpack = () => call("manage_packing_list", { action: "remove_item", itemName: "Hat" });
    const first = await ask(unpack(), {});
    const second = await ask(unpack(), {});
    expect((await press(first.done.pendingConfirmations[0].id)).status).toBe(404);
    expect((await press(second.done.pendingConfirmations[0].id)).body.success).toBe(true);
  });

  it("keeps the price of a stop a new plan moves to another day", async () => {
    const { done } = await ask(
      call("finalize_trip_plan", {
        itinerary: [
          { activities: [{ title: "Louvre" }] },
          { activities: [{ title: "Dinner" }, { title: "Dinner" }, { title: "Louvre" }] },
          { activities: [{ title: "Dinner" }, { title: "Louvre" }] },
        ],
      }),
      {},
    );
    expect((await press(done.pendingConfirmations[0].id)).body.success).toBe(true);
    const day2 = ((await TripModel.findById(tripId).lean()) as any).itinerary[1].activities;
    expect(day2.map((s: any) => s.cost)).toEqual([900, 900, 1500]);
    expect(new Set(day2.map((s: any) => s.id)).size).toBe(3);
  });

  it("puts two things to pack on one list", async () => {
    const pack = (itemName: string, index: number) => ({
      index,
      id: `p${index}`,
      function: {
        name: "manage_packing_list",
        arguments: JSON.stringify({ tripId, action: "add_item", itemName }),
      },
    });
    await ask({ tool_calls: [pack("Hat", 0), pack("Sunscreen", 1)] }, { content: "Both added." });
    const lists = await PackingListModel.find({ tripId }).lean();
    expect(lists.map((l) => l.items.map((i: any) => i.name))).toEqual([["Hat", "Sunscreen"]]);
  });

  it("still offers Undo when telling the others fails", async () => {
    vi.spyOn(notifications, "notifyTripParticipants").mockRejectedValue(new Error("no luck"));
    const { done } = await ask(add(), { content: "Added." });
    expect(done.undo.summary).toContain("Orsay");
    expect((await stops())[0]).toContain("Orsay");
  });

  it("can list their trips", async () => {
    await ask(call("list_trips", {}), { content: "Paris." });
    const heard = model.create.mock.calls[1][0].messages.find(
      (m: any) => m.role === "tool",
    ).content;
    expect(JSON.parse(heard).data.trips).toMatchObject([{ destination: "Paris" }]);
  });
});

it("is offered nothing its own checks refuse", () => {
  for (const { function: tool } of TRIPMATE_TOOLS as any[]) {
    const known = Object.keys((toolSchemas[tool.name] as any).shape ?? {});
    if (known.length)
      expect(known, tool.name).toEqual(
        expect.arrayContaining(Object.keys(tool.parameters.properties)),
      );
  }
});

describe("what the server logs", () => {
  it("says why a tool failed", async () => {
    await ask(swap({ activityId: "zz" }), { content: "Not found." });
    expect(entry("ATLAS_TOOL_FAILED")).toMatchObject({
      tool: "modify_itinerary",
      error: expect.stringContaining("No such stop on Day 3"),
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
  expect(prompt).toMatch(/two readings would change different things/);
  expect(prompt).toMatch(/ask\s+one short question/);
});
