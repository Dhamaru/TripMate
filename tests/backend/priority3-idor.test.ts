/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("@shared/schema", () => {
  const TripModel: any = { findOne: vi.fn() };
  const UserModel: any = {};
  const PushSubscriptionModel: any = {
    findOneAndUpdate: vi.fn(),
    create: vi.fn(),
  };
  const AtlasConversationModel: any = {};
  const SessionModel: any = {};
  return { TripModel, UserModel, PushSubscriptionModel, AtlasConversationModel, SessionModel };
});

const orchestratorRun = vi.hoisted(() => vi.fn());
vi.mock("../../server/agent/multiAgent/MasterOrchestrator", () => ({
  MasterOrchestrator: class {
    run = orchestratorRun;
  },
}));
vi.mock("../../server/models/AgentJob", () => ({ AgentJob: { findOne: vi.fn(), find: vi.fn() } }));
vi.mock("../../server/logger", () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const runAgentLoop = vi.hoisted(() => vi.fn());
const getHistory = vi.hoisted(() => vi.fn());
const addMessages = vi.hoisted(() => vi.fn());
const clearHistory = vi.hoisted(() => vi.fn());
vi.mock("../../server/agent/agentLoop", () => ({ runAgentLoop }));
vi.mock("../../server/agent/memory", () => ({
  AtlasMemoryService: { getHistory, addMessages, clearHistory },
}));
vi.mock("../../server/AiUtilitiesService", () => ({
  AiUtilitiesService: class {},
}));
vi.mock("../../server/services/SocketService", () => ({
  socketService: {
    broadcastMutation: vi.fn(),
    pushNotificationRead: vi.fn(),
    pushNotificationDeleted: vi.fn(),
  },
}));
vi.mock("../../server/models/PendingAgentAction", () => ({
  PendingAgentActionModel: {
    create: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    updateOne: vi.fn(),
  },
}));

import { TripModel, PushSubscriptionModel } from "@shared/schema";
import { runPipeline, streamResults } from "../../server/controllers/orchestrator.controller";
import { chat, stream } from "../../server/controllers/agent.controller";
import { subscribe } from "../../server/controllers/push.controller";
import { getCollaborators } from "../../server/controllers/collaborator.controller";
import { errorHandler } from "../../server/middleware/errorHandler.middleware";
import { ForbiddenError } from "../../server/errors";

function makeTrip(overrides: Record<string, unknown> = {}) {
  return {
    _id: "507f1f77bcf86cd799439011",
    userId: "owner1",
    destination: "Goa",
    collaborators: [
      { userId: "editor1", role: "editor" },
      { userId: "viewer1", role: "viewer" },
    ],
    ...overrides,
  };
}

function authedApp(userId = "owner1") {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = { _id: userId, id: userId };
    next();
  });
  app.post("/orchestrator/run", runPipeline);
  app.post("/orchestrator/stream", streamResults);
  app.post("/agent/chat", chat);
  app.get("/agent/chat/stream", stream);
  app.post("/push/subscribe", subscribe);
  app.get("/trips/:id/collaborators", getCollaborators);
  app.use(errorHandler);
  return app;
}

describe("Priority 3 IDOR fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getHistory.mockResolvedValue([]);
    addMessages.mockResolvedValue(undefined);
    runAgentLoop.mockResolvedValue({
      message: "ok",
      toolsUsed: [],
      confidence: { score: 1 },
      feasibilityScore: 1,
      mutations: [],
      structuredData: null,
      pendingConfirmation: null,
    });
    orchestratorRun.mockImplementation(async (_input: any, res?: any) => {
      if (res?.write) {
        res.write('event: done\ndata: {"ok":true}\n\n');
        res.end();
      }
      return { ok: true, results: [] };
    });
  });

  describe("orchestrator run/stream", () => {
    it("owner allowed when tripId present (run)", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("owner1");
      const res = await request(app)
        .post("/orchestrator/run")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(200);
      expect(orchestratorRun).toHaveBeenCalledOnce();
    });

    it("editor allowed when tripId present (run)", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("editor1");
      const res = await request(app)
        .post("/orchestrator/run")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(200);
      expect(orchestratorRun).toHaveBeenCalledOnce();
    });

    it("viewer denied when tripId present (run)", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("viewer1");
      const res = await request(app)
        .post("/orchestrator/run")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Trip not found");
      expect(orchestratorRun).not.toHaveBeenCalled();
    });

    it("non-member denied generic when tripId present (run)", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("stranger1");
      const res = await request(app)
        .post("/orchestrator/run")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Trip not found");
      expect(orchestratorRun).not.toHaveBeenCalled();
    });

    it("no-trip request allowed (run)", async () => {
      const app = authedApp("owner1");
      const res = await request(app).post("/orchestrator/run").send({ trigger: "manual" });
      expect(res.status).toBe(200);
      expect(TripModel.findOne).not.toHaveBeenCalled();
      expect(orchestratorRun).toHaveBeenCalledOnce();
    });

    it("invalid tripId denied (run)", async () => {
      const app = authedApp("owner1");
      const res = await request(app)
        .post("/orchestrator/run")
        .send({ trigger: "manual", tripId: "not-an-objectid" });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Trip not found");
      expect(orchestratorRun).not.toHaveBeenCalled();
    });

    it("owner/editor allowed and viewer/non-member denied for stream", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const appOwner = authedApp("owner1");
      const okOwner = await request(appOwner)
        .post("/orchestrator/stream")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(okOwner.status).toBe(200);
      expect(okOwner.headers["content-type"]).toContain("text/event-stream");

      const sseRun = async (_input: any, res?: any) => {
        if (res?.write) {
          res.write('event: done\ndata: {"ok":true}\n\n');
          res.end();
        }
        return { ok: true, results: [] };
      };

      vi.clearAllMocks();
      orchestratorRun.mockImplementation(sseRun);
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const appEditor = authedApp("editor1");
      const okEditor = await request(appEditor)
        .post("/orchestrator/stream")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(okEditor.status).toBe(200);

      vi.clearAllMocks();
      orchestratorRun.mockImplementation(sseRun);
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const appViewer = authedApp("viewer1");
      const deniedViewer = await request(appViewer)
        .post("/orchestrator/stream")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(deniedViewer.status).toBe(404);
      expect(orchestratorRun).not.toHaveBeenCalled();

      vi.clearAllMocks();
      orchestratorRun.mockImplementation(sseRun);
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const appStranger = authedApp("stranger1");
      const deniedStranger = await request(appStranger)
        .post("/orchestrator/stream")
        .send({ trigger: "manual", tripId: "507f1f77bcf86cd799439011" });
      expect(deniedStranger.status).toBe(404);
      expect(orchestratorRun).not.toHaveBeenCalled();
    });

    it("invalid tripId denied (stream)", async () => {
      const app = authedApp("owner1");
      const res = await request(app)
        .post("/orchestrator/stream")
        .send({ trigger: "manual", tripId: "bad-id" });
      expect(res.status).toBe(404);
      expect(orchestratorRun).not.toHaveBeenCalled();
    });

    it("no-trip request allowed (stream)", async () => {
      const app = authedApp("owner1");
      const res = await request(app).post("/orchestrator/stream").send({ trigger: "manual" });
      expect(res.status).toBe(200);
      expect(TripModel.findOne).not.toHaveBeenCalled();
      expect(orchestratorRun).toHaveBeenCalledOnce();
    });
  });

  describe("agent chat/stream", () => {
    it("member viewer allowed for real trip chat", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("viewer1");
      const res = await request(app)
        .post("/agent/chat")
        .send({ message: "hi", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(200);
      expect(runAgentLoop).toHaveBeenCalledOnce();
      expect(getHistory).toHaveBeenCalledWith("507f1f77bcf86cd799439011", "viewer1");
      expect(addMessages).toHaveBeenCalledOnce();
    });

    it("non-member denied and agent not run/history not created (chat)", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("stranger1");
      const res = await request(app)
        .post("/agent/chat")
        .send({ message: "hi", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Trip not found");
      expect(runAgentLoop).not.toHaveBeenCalled();
      expect(getHistory).not.toHaveBeenCalled();
      expect(addMessages).not.toHaveBeenCalled();
    });

    it("general/no-trip chat allowed (chat)", async () => {
      const app = authedApp("owner1");
      const res = await request(app).post("/agent/chat").send({ message: "hello there" });
      expect(res.status).toBe(200);
      expect(TripModel.findOne).not.toHaveBeenCalled();
      expect(runAgentLoop).toHaveBeenCalledOnce();
      expect(getHistory).toHaveBeenCalledWith("general:owner1", "owner1");
    });

    it("member viewer allowed for real trip stream", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("viewer1");
      const res = await request(app)
        .get("/agent/chat/stream")
        .query({ message: "hi", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/event-stream");
      expect(runAgentLoop).toHaveBeenCalledOnce();
      expect(getHistory).toHaveBeenCalledWith("507f1f77bcf86cd799439011", "viewer1");
    });

    it("non-member denied and agent not run/history not created (stream)", async () => {
      (TripModel.findOne as any).mockResolvedValue(makeTrip());
      const app = authedApp("stranger1");
      const res = await request(app)
        .get("/agent/chat/stream")
        .query({ message: "hi", tripId: "507f1f77bcf86cd799439011" });
      expect(res.status).toBe(404);
      expect(runAgentLoop).not.toHaveBeenCalled();
      expect(getHistory).not.toHaveBeenCalled();
      expect(addMessages).not.toHaveBeenCalled();
    });

    it("general/no-trip stream allowed", async () => {
      const app = authedApp("owner1");
      const res = await request(app).get("/agent/chat/stream").query({ message: "hello there" });
      expect(res.status).toBe(200);
      expect(TripModel.findOne).not.toHaveBeenCalled();
      expect(runAgentLoop).toHaveBeenCalledOnce();
      expect(getHistory).toHaveBeenCalledWith("general:owner1", "owner1");
    });
  });

  describe("push subscribe", () => {
    it("new endpoint created for session user", async () => {
      (PushSubscriptionModel.findOneAndUpdate as any).mockResolvedValue(null);
      (PushSubscriptionModel.create as any).mockResolvedValue({ ok: true });
      const app = authedApp("user1");
      const res = await request(app)
        .post("/push/subscribe")
        .send({
          endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
          keys: { p256dh: "p", auth: "a" },
        });
      expect(res.status).toBe(201);
      expect(PushSubscriptionModel.findOneAndUpdate).toHaveBeenCalledWith(
        { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", userId: "user1" },
        { $set: { keys: { p256dh: "p", auth: "a" } } },
        { returnDocument: "after" },
      );
      expect(PushSubscriptionModel.create).toHaveBeenCalledWith({
        userId: "user1",
        endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
        keys: { p256dh: "p", auth: "a" },
      });
    });

    it("same-user re-subscribe updates keys", async () => {
      (PushSubscriptionModel.findOneAndUpdate as any).mockResolvedValue({
        _id: "sub1",
        userId: "user1",
      });
      const app = authedApp("user1");
      const res = await request(app)
        .post("/push/subscribe")
        .send({
          endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
          keys: { p256dh: "newp", auth: "newa" },
        });
      expect(res.status).toBe(201);
      expect(PushSubscriptionModel.create).not.toHaveBeenCalled();
    });

    it("other-user endpoint reassignment denied and original owner unchanged", async () => {
      (PushSubscriptionModel.findOneAndUpdate as any)
        .mockResolvedValueOnce(null) // initial same-user update miss
        .mockResolvedValueOnce(null); // retry after duplicate also miss
      (PushSubscriptionModel.create as any).mockRejectedValue({ code: 11000 });
      const app = authedApp("attacker");
      const res = await request(app)
        .post("/push/subscribe")
        .send({
          endpoint: "https://fcm.googleapis.com/fcm/send/victim-endpoint",
          keys: { p256dh: "p", auth: "a" },
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Could not save push subscription");
      // No unscoped update/upsert was attempted; only user-scoped updates.
      expect(PushSubscriptionModel.findOneAndUpdate).toHaveBeenCalledTimes(2);
      for (const call of (PushSubscriptionModel.findOneAndUpdate as any).mock.calls) {
        expect(call[0]).toMatchObject({ userId: "attacker" });
      }
      expect(PushSubscriptionModel.create).toHaveBeenCalledTimes(1);
    });
  });

  describe("collaborators list regression", () => {
    it("member allowed", async () => {
      const populate = vi.fn().mockResolvedValue({
        ...makeTrip(),
        collaborators: [{ userId: { _id: "editor1", firstName: "E" }, role: "editor" }],
      });
      (TripModel.findOne as any).mockReturnValue({ populate });
      const app = authedApp("editor1");
      const res = await request(app).get("/trips/507f1f77bcf86cd799439011/collaborators");
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(TripModel.findOne).toHaveBeenCalledWith({
        $or: [
          { _id: "507f1f77bcf86cd799439011", userId: "editor1" },
          { _id: "507f1f77bcf86cd799439011", "collaborators.userId": "editor1" },
        ],
      });
    });

    it("non-member denied", async () => {
      const populate = vi.fn().mockResolvedValue(null);
      (TripModel.findOne as any).mockReturnValue({ populate });
      const app = authedApp("stranger1");
      const res = await request(app).get("/trips/507f1f77bcf86cd799439011/collaborators");
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/not found|access denied/i);
    });
  });
});
