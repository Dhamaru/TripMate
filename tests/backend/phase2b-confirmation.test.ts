/** @vitest-environment node */
/**
 * Phase 2B — server-verified confirmation for destructive Atlas tools.
 * All models and the AI service are mocked: no live Gemini call and no live DB.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "crypto";
import express from "express";
import request from "supertest";

const { pendingRows } = vi.hoisted(() => ({ pendingRows: new Map<string, any>() }));

vi.mock("@shared/schema", () => {
  const TripModel: any = {
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    findByIdAndUpdate: vi.fn(),
    exists: vi.fn(),
  };
  const UserModel: any = {
    findOne: vi.fn(),
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
  };
  const JournalEntryModel: any = { create: vi.fn() };
  const PackingListModel: any = { findOne: vi.fn() };
  return { TripModel, UserModel, JournalEntryModel, PackingListModel };
});

vi.mock("../../server/models/PendingAgentAction", () => {
  const PendingAgentActionModel: any = {
    __rows: pendingRows,
    create: vi.fn(async (doc: any) => {
      const _id = randomBytes(12).toString("hex");
      const row = { _id, ...doc };
      pendingRows.set(_id, row);
      return { ...row };
    }),
    findOne: vi.fn(async (filter: any) => {
      const row = filter?._id ? pendingRows.get(String(filter._id)) : null;
      return row ? { ...row } : null;
    }),
    find: (f: any) => ({
      lean: async () => [...pendingRows.values()].filter((r) => r.toolName === f.toolName),
    }),
    updateMany: vi.fn(async () => ({ modifiedCount: 0 })),
    updateOne: vi.fn(async (filter: any, update: any) => {
      const row = filter?._id ? pendingRows.get(String(filter._id)) : null;
      if (!row || row.status !== filter.status) return { modifiedCount: 0 };
      Object.assign(row, update.$set);
      return { modifiedCount: 1 };
    }),
    findOneAndUpdate: vi.fn(async (filter: any, update: any) => {
      const row = filter?._id ? pendingRows.get(String(filter._id)) : null;
      if (!row) return null;
      for (const [key, cond] of Object.entries(filter)) {
        if (cond && typeof cond === "object" && "$gt" in (cond as any)) {
          if (!(new Date(row[key]).getTime() > (cond as any).$gt.getTime())) return null;
        } else if (row[key] !== cond) {
          return null;
        }
      }
      Object.assign(row, update.$set);
      return { ...row };
    }),
  };
  return { PendingAgentActionModel };
});

vi.mock("../../server/services/SocketService", () => ({
  socketService: { broadcastMutation: vi.fn(), removeFromTrip: vi.fn() },
}));
vi.mock("../../server/notifications", () => ({
  notifyUser: vi.fn(),
  notifyTripParticipants: vi.fn(),
}));
vi.mock("../../server/email", () => ({ sendCollaboratorInviteEmail: vi.fn() }));
vi.mock("../../server/cache", () => ({
  cacheService: { get: vi.fn(() => undefined), set: vi.fn() },
  CACHE_TTL: { WEATHER: 1 },
}));
vi.mock("../../server/AiUtilitiesService", () => ({
  AiUtilitiesService: class {
    translate = vi.fn();
  },
}));
vi.mock("../../server/middleware/auth.middleware", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    const user = req.headers["x-test-user"];
    if (!user) return next(new Error("Authentication required"));
    req.user = { _id: user, id: user };
    next();
  },
}));

import { TripModel, UserModel, PackingListModel } from "@shared/schema";
import { PendingAgentActionModel } from "../../server/models/PendingAgentAction";
import { executeTool } from "../../server/agent/tools/executor";
import {
  computeActionHash,
  GENERIC_PENDING_ERROR,
  PENDING_ACTION_TTL_MS,
} from "../../server/agent/pendingActions";
import agentRoutes from "../../server/routes/agent.routes";
import { errorHandler } from "../../server/middleware/errorHandler.middleware";

const app = express();
app.use(express.json());
app.use("/api/v1/agent", agentRoutes);
app.use(errorHandler);

function makeTrip(overrides: Record<string, unknown> = {}) {
  return {
    _id: "trip1",
    userId: "owner1",
    destination: "Goa",
    collaborators: [
      { userId: "editor1", role: "editor" },
      { userId: "viewer1", role: "viewer" },
    ],
    itinerary: [
      { dayIndex: 0, day: 1, activities: [{ id: "a1", title: "Beach Walk", time: "09:00 AM" }] },
    ],
    expenses: [{ id: "e1", amount: 500, currency: "INR", description: "Dinner", category: "food" }],
    markModified: vi.fn(),
    save: vi.fn(),
    ...overrides,
  };
}

let currentTrip: any;

const deps: any = {
  openai: null,
  TripModel,
  aiService: {
    emergency: vi.fn(),
    searchPlaces: vi.fn(),
    calculateBudgetBreakdown: vi.fn(),
    getTravelHacks: vi.fn(),
    augmentJournalEntry: vi.fn(),
    peekWeather: vi.fn(),
    resolveCoordinates: vi.fn(),
  },
};

const context = (userId: string) => ({ userId, tripId: "trip1", requestId: "req1" }) as any;

function rows(): any[] {
  return Array.from(pendingRows.values());
}

async function createPendingViaExecutor(
  toolName: string,
  args: Record<string, unknown>,
  userId: string,
) {
  const res = await executeTool(toolName, JSON.stringify(args), context(userId), deps);
  expect(res.success).toBe(false);
  expect((res.data as any)?.requiresConfirmation).toBe(true);
  return { res, pendingActionId: (res.data as any).pendingActionId as string };
}

beforeEach(() => {
  vi.clearAllMocks();
  pendingRows.clear();
  currentTrip = makeTrip();
  (TripModel.findOne as any).mockImplementation(async (filter: any) =>
    filter?._id === "trip1" ? currentTrip : null,
  );
  (TripModel.findOneAndUpdate as any).mockImplementation(async (filter: any, update: any) => {
    if (update?.$pull?.expenses) {
      return {
        ...currentTrip,
        expenses: currentTrip.expenses.filter((e: any) => e.id !== filter["expenses.id"]),
      };
    }
    return currentTrip;
  });
  (TripModel.exists as any).mockResolvedValue(true);
  (TripModel.findByIdAndUpdate as any).mockResolvedValue(currentTrip);
  (UserModel.findById as any).mockReturnValue({
    select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(null) }),
  });
});

describe("Phase 2B — server-verified confirmation (DB-backed, single-use)", () => {
  it("a) gated tool creates a DB pending action with specific summary and does NOT execute the handler", async () => {
    const { res, pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );

    const data = res.data as any;
    expect(data.summary).toBe("Remove expense ₹500 Dinner, on your Goa trip?");
    expect(new Date(data.expiresAt).getTime() - Date.now()).toBeGreaterThan(
      PENDING_ACTION_TTL_MS - 5000,
    );
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(PendingAgentActionModel.create).toHaveBeenCalledTimes(1);

    const stored = pendingRows.get(pendingActionId);
    expect(stored).toMatchObject({
      userId: "owner1",
      tripId: "trip1",
      toolName: "apply_trip_changes",
      action: "save",
      args: { action: "save", changes: [{ kind: "removeExpense", id: "e1" }] },
      summary: "Remove expense ₹500 Dinner, on your Goa trip?",
      status: "pending",
    });
    // Only Zod-parsed args are stored, with a server-computed hash.
    expect(stored.actionHash).toBe(
      computeActionHash({
        userId: "owner1",
        tripId: "trip1",
        toolName: "apply_trip_changes",
        action: "save",
        args: { action: "save", changes: [{ kind: "removeExpense", id: "e1" }] },
      }),
    );
  });

  it("b) confirm by the same user executes the handler exactly once", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );
    const res = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(TripModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(TripModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: "trip1", updatedAt: undefined },
      { $set: { expenses: [] } },
      { returnDocument: "after" },
    );
    expect(pendingRows.get(pendingActionId).status).toBe("used");
    expect(pendingRows.get(pendingActionId).usedAt).toBeInstanceOf(Date);
  });

  it("c) confirm by a different user is rejected, does not execute, and does not leak the summary", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );
    const res = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "attacker")
      .send({ pendingActionId });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe(GENERIC_PENDING_ERROR);
    expect(JSON.stringify(res.body)).not.toContain("₹500");
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(pendingRows.get(pendingActionId).status).toBe("pending");
  });

  it("c2) confirm body rejects extra fields including confirmed:true", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );
    for (const extra of [{ confirmed: true }, { userId: "owner1" }, { args: {} }]) {
      const res = await request(app)
        .post("/api/v1/agent/confirm-action")
        .set("x-test-user", "owner1")
        .send({ pendingActionId, ...extra });
      expect(res.status).toBe(400);
    }
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("d) replaying the same pendingActionId a second time is rejected", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );
    const first = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });
    expect(second.status).toBe(404);
    expect(second.body.error).toBe(GENERIC_PENDING_ERROR);
    expect(TripModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it("e) an expired pending action is rejected (code check, not only TTL)", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );
    pendingRows.get(pendingActionId).expiresAt = new Date(Date.now() - 1000);

    const res = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe(GENERIC_PENDING_ERROR);
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(pendingRows.get(pendingActionId).status).toBe("expired");
  });

  it("f) a rejected pending action can never later be confirmed", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );
    const wrongUser = await request(app)
      .post("/api/v1/agent/reject-action")
      .set("x-test-user", "attacker")
      .send({ pendingActionId });
    expect(wrongUser.status).toBe(404);

    const rejected = await request(app)
      .post("/api/v1/agent/reject-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });
    expect(rejected.status).toBe(200);
    expect(rejected.body.success).toBe(true);
    expect(pendingRows.get(pendingActionId).status).toBe("rejected");

    const confirm = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });
    expect(confirm.status).toBe(404);
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("g1) role revoked editor -> viewer between creation and confirm rejects confirmation", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "editor1",
    );
    // Revoke editor role after the pending was created.
    currentTrip.collaborators = [{ userId: "editor1", role: "viewer" }];

    const res = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "editor1")
      .send({ pendingActionId });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe(GENERIC_PENDING_ERROR);
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("g2) owner removed between creation and confirm rejects confirmation", async () => {
    const { pendingActionId } = await createPendingViaExecutor(
      "manage_collaborator",
      { tripId: "trip1", action: "add", email: "friend@example.com", role: "editor" },
      "owner1",
    );
    currentTrip.userId = "someoneElse";

    const res = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe(GENERIC_PENDING_ERROR);
    expect(TripModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("g3) executor checks RBAC/minRole BEFORE creating a pending action", async () => {
    const res = await executeTool(
      "manage_collaborator",
      JSON.stringify({ tripId: "trip1", action: "add", email: "x@example.com", role: "editor" }),
      context("viewer1"),
      deps,
    );
    expect(res.success).toBe(false);
    expect((res.data as any)?.requiresConfirmation).toBeUndefined();
    expect(rows()).toHaveLength(0);

    const viewerModify = await executeTool(
      "modify_itinerary",
      JSON.stringify({ tripId: "trip1", action: "remove_activity", dayIndex: 0, activityId: "a1" }),
      context("viewer1"),
      deps,
    );
    expect(viewerModify.success).toBe(false);
    expect(rows()).toHaveLength(0);
  });

  it("h) model args with confirmed:true still do not execute directly or bypass gating", async () => {
    const res = await executeTool(
      "manage_expense",
      JSON.stringify({ tripId: "trip1", action: "remove", expenseId: "e1", confirmed: true }),
      context("owner1"),
      deps,
    );
    expect(res.success).toBe(false);
    expect((res.data as any)?.requiresConfirmation).toBeUndefined();
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
  });

  it("i) tampered / non-existent pendingActionId is rejected generically", async () => {
    const nonexistent = randomBytes(12).toString("hex");
    const missing = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId: nonexistent });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe(GENERIC_PENDING_ERROR);

    for (const id of ["not-an-object-id", ""]) {
      const malformed = await request(app)
        .post("/api/v1/agent/confirm-action")
        .set("x-test-user", "owner1")
        .send({ pendingActionId: id });
      expect(malformed.status).toBe(400);
      expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
    }

    const { pendingActionId } = await createPendingViaExecutor(
      "manage_expense",
      { tripId: "trip1", action: "remove", expenseId: "e1" },
      "owner1",
    );
    // Simulate DB tampering of the stored args or hash.
    pendingRows.get(pendingActionId).args = {
      ...pendingRows.get(pendingActionId).args,
      changes: [{ kind: "removeExpense", id: "e2" }],
    };
    const tampered = await request(app)
      .post("/api/v1/agent/confirm-action")
      .set("x-test-user", "owner1")
      .send({ pendingActionId });
    expect(tampered.status).toBe(404);
    expect(tampered.body.error).toBe(GENERIC_PENDING_ERROR);
    expect(TripModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("j) adding an expense runs without confirmation, taking a packing item off does not", async () => {
    const add = await executeTool(
      "manage_expense",
      JSON.stringify({
        tripId: "trip1",
        action: "add",
        amount: 100,
        currency: "INR",
        category: "food",
      }),
      context("editor1"),
      deps,
    );
    expect(add.success).toBe(true);
    expect(TripModel.findOneAndUpdate).toHaveBeenCalledTimes(1);

    const save = vi.fn();
    (PackingListModel.findOne as any).mockReturnValue({
      sort: vi.fn().mockResolvedValue({
        items: [{ id: "i1", name: "Sunscreen", packed: false }],
        save,
      }),
    });
    const packing = await executeTool(
      "manage_packing_list",
      JSON.stringify({ tripId: "trip1", action: "remove_item", itemId: "i1" }),
      context("editor1"),
      deps,
    );
    expect(packing.data).toMatchObject({
      requiresConfirmation: true,
      summary: 'Remove "Sunscreen" from the packing list for Goa?',
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("k) server summaries are specific for collaborator, itinerary removal and finalization", async () => {
    const collab = await createPendingViaExecutor(
      "manage_collaborator",
      { tripId: "trip1", action: "add", email: "friend@example.com", role: "viewer" },
      "owner1",
    );
    expect((collab.res.data as any).summary).toBe("Add friend@example.com as a viewer on Goa?");

    const removeCollab = await createPendingViaExecutor(
      "manage_collaborator",
      { tripId: "trip1", action: "remove", collaboratorId: "editor1" },
      "owner1",
    );
    expect((removeCollab.res.data as any).summary).toBe("Remove editor1 from Goa?");

    const removeActivity = await createPendingViaExecutor(
      "modify_itinerary",
      { tripId: "trip1", action: "remove_activity", dayIndex: 0, activityId: "a1" },
      "editor1",
    );
    expect((removeActivity.res.data as any).summary).toBe(
      'Remove "Beach Walk" from Day 1, on your Goa trip?',
    );

    const finalize = await createPendingViaExecutor(
      "finalize_trip_plan",
      { tripId: "trip1", itinerary: [{ day: 1, activities: [] }] },
      "owner1",
    );
    expect((finalize.res.data as any).summary).toBe(
      "Finalize the 1-day itinerary for Goa? These stops would go: Beach Walk.",
    );
  });
});
