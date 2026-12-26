/** @vitest-environment node */
/** The helpers behind collaborate_with_agents only get the tools they were given. No model is called: its replies are scripted. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JournalEntryModel, TripModel } from "@shared/schema";
// First: it and the helpers import each other, and the app loads it first too.
import * as executor from "../../server/agent/tools/executor";
import { TRIPMATE_TOOLS } from "../../server/agent/tools/definitions";
import { BudgetAgent } from "../../server/agent/multiAgent/agents/BudgetAgent";
import { HeroImageAgent } from "../../server/agent/multiAgent/agents/HeroImageAgent";
import { ItineraryAgent } from "../../server/agent/multiAgent/agents/ItineraryAgent";
import { JournalAgent } from "../../server/agent/multiAgent/agents/JournalAgent";
import { MapAgent } from "../../server/agent/multiAgent/agents/MapAgent";
import { PackingAgent } from "../../server/agent/multiAgent/agents/PackingAgent";
import { SuggestionAgent } from "../../server/agent/multiAgent/agents/SuggestionAgent";
import { PendingAgentActionModel } from "../../server/models/PendingAgentAction";
import { clearDB, closeDB, connectDB } from "../helpers/db";
import { createTrip } from "../helpers/factories";

beforeAll(connectDB);
afterAll(closeDB);

let tripId: string;
beforeEach(async () => {
  vi.restoreAllMocks();
  await clearDB();
  const trip = await TripModel.create(createTrip("asha", { destination: "Goa" } as any) as any);
  tripId = String(trip._id);
});

/** The helper's model makes these calls, then stops. Returns what the helper offered it and what came back. */
async function run(Agent: new () => any, calls: [tool: string, args: Record<string, unknown>][]) {
  const requests: any[] = [];
  const agent = new Agent();
  agent.openai = {
    chat: {
      completions: {
        create: async (body: any) => {
          requests.push({ ...body, messages: [...body.messages] });
          const message =
            requests.length > 1
              ? { role: "assistant", content: "{}" }
              : {
                  role: "assistant",
                  tool_calls: calls.map(([name, args], i) => ({
                    id: `c${i}`,
                    type: "function",
                    function: { name, arguments: JSON.stringify(args) },
                  })),
                };
          return { choices: [{ message }], usage: { total_tokens: 1 } };
        },
      },
    },
  };
  await agent.run({ trigger: "chat_message", userId: "asha", tripId, context: {} });
  return {
    offered: requests[0].tools.map((t: any) => t.function.name) as string[],
    answers: (requests[1]?.messages ?? [])
      .filter((m: any) => m.role === "tool")
      .map((m: any) => ({ id: m.tool_call_id, ...JSON.parse(m.content) })),
  };
}

const agents = [
  BudgetAgent,
  HeroImageAgent,
  ItineraryAgent,
  JournalAgent,
  MapAgent,
  PackingAgent,
  SuggestionAgent,
];

describe("helper agents and their tools", () => {
  it.each(agents.map((a) => [a.name, a] as const))(
    "%s can't write with tools it wasn't given",
    async (_name, Agent) => {
      const before = await TripModel.findById(tripId).lean();
      const { answers } = await run(Agent, [
        [
          "manage_expense",
          { tripId, action: "add", amount: 900, category: "Food", description: "Dinner" },
        ],
        [
          "modify_itinerary",
          { tripId, action: "add_activity", dayIndex: 0, activity: { title: "Baga beach" } },
        ],
        ["create_journal_entry", { tripId, title: "Day one", content: "We went to the beach." }],
      ]);
      expect(answers).toHaveLength(3);
      for (const a of answers) {
        expect(a).toMatchObject({ success: false, error: expect.stringMatching(/not available/) });
      }
      expect(await TripModel.findById(tripId).lean()).toEqual(before);
      expect(await JournalEntryModel.countDocuments()).toBe(0);
      expect(await PendingAgentActionModel.countDocuments()).toBe(0);
    },
  );

  it.each(agents.map((a) => [a.name, a] as const))(
    "%s runs exactly the tools it was offered, out of every tool there is",
    async (_name, Agent) => {
      const ran = vi.spyOn(executor, "executeTool").mockResolvedValue({ success: true } as any);
      const all = [...TRIPMATE_TOOLS.map((t) => t.function.name), "no_such_tool"];
      const { offered } = await run(
        Agent,
        all.map((name) => [name, {}]),
      );
      expect(offered.length).toBeGreaterThan(0);
      expect(offered.length).toBeLessThan(TRIPMATE_TOOLS.length);
      expect(ran.mock.calls.map((c) => c[0]).sort()).toEqual([...offered].sort());
    },
  );

  it("still lets a helper use a tool it was given, for real", async () => {
    const { answers } = await run(JournalAgent, [["get_trip_details", { tripId }]]);
    expect(answers[0].success).toBe(true);
    expect(JSON.stringify(answers[0].data)).toContain("Goa");
  });
});
