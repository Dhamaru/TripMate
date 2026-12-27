/** @vitest-environment node */
/** Atlas has to find the trips of everyone who signed up with Google. Their id is their
 * email address, and Atlas used to answer "Trip not found" for every trip they saved. */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { SessionModel, TripModel, UserModel } from "@shared/schema";
import { runAgentLoop } from "../../server/agent/agentLoop";
import { manageCollaboratorArgsSchema } from "../../server/agent/tools/toolSchemas";
import { config } from "../../server/config";
import { app } from "../../server/index";
import { clearDB, closeDB, connectDB } from "../helpers/db";

vi.mock("../../server/agent/agentLoop", async (orig) => ({
  ...((await orig()) as object),
  runAgentLoop: vi.fn(async () => ({
    message: "Hello",
    toolsUsed: [],
    outcome: "answered",
    confidence: { score: 1 },
  })),
}));

const GOOGLE = "asha.k+trips@example.com";
const tokens: Record<string, string> = {};

beforeAll(connectDB);
afterAll(closeDB);
beforeEach(async () => {
  await clearDB();
  vi.mocked(runAgentLoop).mockClear();
  for (const id of [
    GOOGLE,
    "o'neil@example.com",
    "stranger@example.com",
    "V1StGXR8_Z5jdHi6B-myT",
  ]) {
    await UserModel.create({
      _id: id,
      email: id.includes("@") ? id : "typed@example.com",
      firstName: "Asha",
    } as any);
    await SessionModel.create({
      sessionId: `s-${id}`,
      tokenHash: `s-${id}`,
      userId: id,
      expiresAt: new Date(Date.now() + 3_600_000),
      revoked: false,
    });
    tokens[id] = jwt.sign({ sub: id, sid: `s-${id}` }, config.JWT_SECRET, { algorithm: "HS256" });
  }
});

const stop = { id: "a1", time: "9:00 AM", title: "Undavalli Caves", type: "sightseeing" };
const common = {
  destination: "Vijayawada, Andhra Pradesh, India",
  startDate: "2027-01-10",
  days: 2,
  currency: "INR",
};
/** What the planner sends for a drafted trip, and for one typed in under "I have a plan". */
const SAVED = {
  drafted: {
    ...common,
    budget: 20000,
    groupSize: "2",
    travelStyle: "standard",
    itinerary: [{ day: 1, activities: [stop] }],
    costBreakdown: { accommodation: 2000, food: 1500, transport: 500, gettingThere: 0, misc: 400 },
  },
  imported: {
    ...common,
    groupSize: "1",
    itinerary: [{ day: 1, theme: "Caves", activities: [{ ...stop, cost: 0, entryFee: 25 }] }],
    notes: "Typed in by hand",
  },
};

const save = async (who: string, trip: object) => {
  const res = await request(app)
    .post("/api/v1/trips")
    .set("Authorization", `Bearer ${tokens[who]}`)
    .send(trip);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return String(res.body.id ?? res.body._id);
};
const ask = (who: string, id: string) =>
  request(app)
    .get(`/api/v1/agent/chat/stream?message=hello&currentTripId=${id}`)
    .set("Authorization", `Bearer ${tokens[who]}`);

for (const who of [GOOGLE, "o'neil@example.com", "V1StGXR8_Z5jdHi6B-myT"])
  for (const [how, trip] of Object.entries(SAVED))
    it(`Atlas answers ${who} about a ${how} trip`, async () => {
      const id = await save(who, trip);
      const open = await request(app)
        .get(`/api/v1/trips/${id}`)
        .set("Authorization", `Bearer ${tokens[who]}`);
      expect(open.status).toBe(200);
      const res = await ask(who, id);
      expect(res.status).toBe(200);
      expect(runAgentLoop).toHaveBeenCalledOnce();
    });

it("still refuses a stranger, and a friend who joined only to vote", async () => {
  const id = await save(GOOGLE, SAVED.imported);
  expect((await ask("stranger@example.com", id)).status).toBe(404);
  await TripModel.updateOne(
    { _id: id },
    {
      $push: {
        collaborators: { userId: "stranger@example.com", role: "viewer", joinedVia: "invite" },
      },
    },
  );
  expect((await ask("stranger@example.com", id)).status).toBe(404);
  expect(runAgentLoop).not.toHaveBeenCalled();
});

it("Atlas can take a Google account off a trip, but no odd ids get through", () => {
  const ok = (collaboratorId: unknown) =>
    manageCollaboratorArgsSchema.safeParse({ action: "remove", collaboratorId }).success;
  expect(ok(GOOGLE)).toBe(true);
  for (const bad of ["$where", "a b", "a\0b", "", { $ne: 1 }]) expect(ok(bad)).toBe(false);
});
