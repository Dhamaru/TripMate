/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import jwt from "jsonwebtoken";
import request from "supertest";
import { io as connect, type Socket } from "socket.io-client";

// Mock external AI & Places providers so no test ever 500s on missing keys or hits network
vi.mock("../../server/agent/agentLoop", () => ({
  runAgentLoop: vi.fn(async () => ({ reply: "mocked", toolsUsed: [] })),
}));
vi.mock("../../server/services/MultiAgentOrchestrator", () => ({
  multiAgentOrchestrator: { generateItinerary: vi.fn(async () => ({ days: [] })) },
}));

import { app } from "../../server/index";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";
import {
  JournalEntryModel,
  NotificationModel,
  PackingListModel,
  SessionModel,
  TripModel,
  UserModel,
} from "@shared/schema";
import { tripHandler } from "../../server/agent/tools/handlers/tripHandler";
import { config } from "../../server/config";
import { socketService } from "../../server/services/SocketService";
import { notifyTripParticipants } from "../../server/notifications";

const once = (s: Socket, ev: string, ms = 2000) =>
  new Promise<any>((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    s.once(ev, (v: any) => {
      clearTimeout(t);
      resolve(v ?? true);
    });
  });

async function createAuthedSession(opts: {
  id: string;
  email?: string;
  firstName: string;
  isGuest?: boolean;
  isRoomGuest?: boolean;
}) {
  await UserModel.create({
    _id: opts.id,
    email: opts.email,
    firstName: opts.firstName,
    lastName: opts.isRoomGuest ? "" : "User",
    isGuest: Boolean(opts.isGuest),
    ...(opts.isRoomGuest ? { isRoomGuest: true } : {}),
  } as any);

  const sid = `sid_${opts.id}_${Date.now()}`;
  await SessionModel.create({
    sessionId: sid,
    tokenHash: sid,
    userId: opts.id,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    revoked: false,
  });

  const token = jwt.sign(
    {
      sub: opts.id,
      sid,
      isGuest: Boolean(opts.isGuest),
      ...(opts.isRoomGuest ? { isRoomGuest: true } : {}),
    },
    config.JWT_SECRET,
    { algorithm: "HS256" },
  );

  return { token, sid };
}

function assertNoEmailsAnywhere(payload: unknown) {
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  expect(serialized).not.toContain("owner-secret@example.com");
  expect(serialized).not.toContain("google-friend@example.com");
}

function assertSanitizedTrip(body: any) {
  expect(body.destination).toBe("Goa");
  expect(body.userId).toBeUndefined();
  expect(body.expenses).toBeUndefined();
  expect(body.budget).toBeUndefined();
  expect(body.notes).toBeUndefined();
  expect(body.shareId).toBeUndefined();
  expect(body.inviteToken).toBeUndefined();
  expect(body.inviteEnabled).toBeUndefined();

  const act = body.itinerary?.[0]?.activities?.[0];
  expect(act).toBeDefined();
  expect(act.userVotes).toBeUndefined();
  expect(act.cost).toBeUndefined();
  expect(act.entryFee).toBeUndefined();
  expect(act.notes).toBeUndefined();

  assertNoEmailsAnywhere(body);
}

describe("Trip Room Permissions, Sanitization & Member Removal", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  async function seedTripWithMembers() {
    const ownerRes = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "owner-secret@example.com", firstName: "Owner" }));
    const ownerId = ownerRes.body.user.id;
    const ownerToken = ownerRes.body.token;

    const roomGuest = await createAuthedSession({
      id: "guest_room_1",
      firstName: "Aarav",
      isGuest: true,
      isRoomGuest: true,
    });

    const googleInviteMember = await createAuthedSession({
      id: "google-friend@example.com",
      email: "google-friend@example.com",
      firstName: "Diya",
      isGuest: false,
      isRoomGuest: false,
    });

    const trip = await TripModel.create({
      ...createTrip(ownerId),
      userId: ownerId,
      destination: "Goa",
      days: 2,
      budget: 45000,
      notes: "Secret hostel lock code 9988",
      expenses: [
        {
          id: "exp1",
          title: "Private advance",
          amount: 5000,
          currency: "INR",
          category: "lodging",
          date: "2026-12-20",
        },
      ],
      shareId: "pub1234567",
      inviteToken: "inv_secret_token_123",
      inviteEnabled: true,
      collaborators: [
        { userId: "guest_room_1", role: "viewer", joinedVia: "invite" },
        { userId: "google-friend@example.com", role: "viewer", joinedVia: "invite" },
      ],
      itinerary: [
        {
          day: 1,
          dayIndex: 0,
          activities: [
            {
              id: "act1",
              title: "Chapora Fort",
              placeName: "Chapora",
              time: "17:00",
              type: "sightseeing",
              cost: 200,
              entryFee: 50,
              notes: "Private guide phone 9876543210",
              votes: 1,
              userVotes: {
                [Buffer.from(ownerId).toString("base64url")]: 1,
              },
            },
          ],
        },
      ],
    } as any);

    return {
      tripId: String(trip._id),
      ownerId,
      ownerToken,
      roomGuestToken: roomGuest.token,
      googleInviteToken: googleInviteMember.token,
    };
  }

  describe("1. Server-side invite/guest allowlist per endpoint (no emails anywhere)", () => {
    it("sanitizes GET /api/v1/trips/:id for a room guest", async () => {
      const { tripId, roomGuestToken } = await seedTripWithMembers();
      const res = await request(app)
        .get(`/api/v1/trips/${tripId}`)
        .set("Authorization", `Bearer ${roomGuestToken}`);
      expect(res.status).toBe(200);
      assertSanitizedTrip(res.body);
    });

    it("tells members the organiser's first name, and nothing else about them", async () => {
      const { tripId, ownerId, ownerToken, roomGuestToken, googleInviteToken } =
        await seedTripWithMembers();
      for (const token of [roomGuestToken, googleInviteToken]) {
        const res = await request(app)
          .get(`/api/v1/trips/${tripId}`)
          .set("Authorization", `Bearer ${token}`);
        expect(res.body.organiserName).toBe("Owner");
        expect(JSON.stringify(res.body)).not.toContain(ownerId);
        assertSanitizedTrip(res.body);
      }
      const own = await request(app)
        .get(`/api/v1/trips/${tripId}`)
        .set("Authorization", `Bearer ${ownerToken}`);
      expect(own.body.organiserName).toBeUndefined();
    });

    it("sanitizes GET /api/v1/trips for a room guest", async () => {
      const { roomGuestToken } = await seedTripWithMembers();
      const res = await request(app)
        .get("/api/v1/trips")
        .set("Authorization", `Bearer ${roomGuestToken}`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(1);
      assertSanitizedTrip(res.body[0]);
    });

    it("sanitizes GET /api/v1/trips/:id/collaborators for a room guest (no emails)", async () => {
      const { tripId, roomGuestToken } = await seedTripWithMembers();
      const res = await request(app)
        .get(`/api/v1/trips/${tripId}/collaborators`)
        .set("Authorization", `Bearer ${roomGuestToken}`);
      expect(res.status).toBe(200);
      assertNoEmailsAnywhere(res.body);
    });

    it("sanitizes POST /api/v1/trips/:id/itinerary/vote response for a room guest", async () => {
      const { tripId, roomGuestToken } = await seedTripWithMembers();
      const res = await request(app)
        .post(`/api/v1/trips/${tripId}/itinerary/vote`)
        .set("Authorization", `Bearer ${roomGuestToken}`)
        .send({ dayIndex: 0, activityId: "act1", vote: 1 });
      expect(res.status).toBe(200);
      assertSanitizedTrip(res.body);
    });

    it("sanitizes DELETE /api/v1/trips/:id/collaborators/:id (leave) response for a room guest", async () => {
      const { tripId, roomGuestToken } = await seedTripWithMembers();
      const res = await request(app)
        .delete(`/api/v1/trips/${tripId}/collaborators/guest_room_1`)
        .set("Authorization", `Bearer ${roomGuestToken}`);
      expect(res.status).toBe(200);
      assertNoEmailsAnywhere(res.body);
      expect(res.body.trip?.expenses).toBeUndefined();
      expect(res.body.trip?.budget).toBeUndefined();
      expect(res.body.trip?.notes).toBeUndefined();
      expect(res.body.trip?.inviteToken).toBeUndefined();
    });

    it("sanitizes responses for a registered (Google/email) user who joined via invite link (joinedVia=invite)", async () => {
      const { tripId, googleInviteToken } = await seedTripWithMembers();
      const res = await request(app)
        .get(`/api/v1/trips/${tripId}`)
        .set("Authorization", `Bearer ${googleInviteToken}`);
      expect(res.status).toBe(200);
      assertSanitizedTrip(res.body);
    });
  });

  describe("2. Deny-by-default for room guests (isRoomGuest: true) per route", () => {
    const blockedCases: Array<{
      method: "get" | "post" | "put";
      path: (id: string) => string;
      body?: any;
    }> = [
      { method: "post", path: () => "/api/v1/agent/chat", body: { message: "hi" } },
      {
        method: "post",
        path: () => "/api/v1/trips/generate-itinerary",
        body: { destination: "Goa", days: 2 },
      },
      { method: "post", path: () => "/api/v1/trips", body: createTrip("guest_room_1") },
      { method: "post", path: (id) => `/api/v1/packing/generate/${id}`, body: {} },
      { method: "post", path: () => "/api/v1/journal", body: { title: "Hi", content: "Test" } },
      { method: "get", path: () => "/api/v1/places/search?q=Goa" },
      { method: "post", path: () => "/api/v1/tools/planTrip", body: { destination: "Goa" } },
      { method: "post", path: () => "/api/v1/orchestrator/run", body: { destination: "Goa" } },
      { method: "put", path: () => "/api/v1/auth/profile", body: { firstName: "Hack" } },
      { method: "get", path: () => "/api/v1/unlisted-future-endpoint" },
    ];

    for (const tc of blockedCases) {
      it(`blocks ${tc.method.toUpperCase()} ${tc.path(":id")} with 403 for isRoomGuest`, async () => {
        const { tripId, roomGuestToken } = await seedTripWithMembers();
        const req = (request(app) as any)
          [tc.method](tc.path(tripId))
          .set("Authorization", `Bearer ${roomGuestToken}`);
        const res = tc.body !== undefined ? await req.send(tc.body) : await req;
        expect(res.status).toBe(403);
      });
    }

    it("keeps 'Continue as guest' (app guest, isRoomGuest=false) working as before", async () => {
      const guestSignin = await request(app)
        .post("/api/v1/auth/guest")
        .send({ over18: true, agreed: true });
      expect(guestSignin.status).toBe(200);
      expect(guestSignin.body.token).toBeDefined();
      expect(guestSignin.body.user.isGuest).toBe(true);
      expect(guestSignin.body.user.isRoomGuest).toBeFalsy();

      const createRes = await request(app)
        .post("/api/v1/trips")
        .set("Authorization", `Bearer ${guestSignin.body.token}`)
        .send(createTrip(guestSignin.body.user.id));
      expect(createRes.status).toBe(201);
    });
  });

  describe("3. Removing a member deletes their votes and recalculates counts", () => {
    it("removes the member's votes from all activities and updates net vote counts", async () => {
      const { tripId, ownerToken, roomGuestToken } = await seedTripWithMembers();

      const voteRes = await request(app)
        .post(`/api/v1/trips/${tripId}/itinerary/vote`)
        .set("Authorization", `Bearer ${roomGuestToken}`)
        .send({ dayIndex: 0, activityId: "act1", vote: 1 });
      expect(voteRes.status).toBe(200);
      expect(voteRes.body.itinerary[0].activities[0].votes).toBe(2);

      const delRes = await request(app)
        .delete(`/api/v1/trips/${tripId}/collaborators/guest_room_1`)
        .set("Authorization", `Bearer ${ownerToken}`);
      expect(delRes.status).toBe(200);

      const refreshed = await TripModel.findById(tripId).lean();
      const act = (refreshed as any).itinerary[0].activities[0];
      const guestVoteKey = Buffer.from("guest_room_1").toString("base64url");
      expect(act.votes).toBe(1);
      expect(act.userVotes?.[guestVoteKey]).toBeUndefined();
    });
  });

  describe("4. Socket.io broadcast sanitization for room guests", () => {
    it("strips private trip fields and emails from trip-mutation broadcasts sent to room-guest sockets", async () => {
      const { tripId } = await seedTripWithMembers();

      const server = http.createServer();
      socketService.init(server);
      await new Promise<void>((r) => server.listen(0, () => r()));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      const guestSid = "sock_guest_sid";
      await SessionModel.create({
        sessionId: guestSid,
        tokenHash: guestSid,
        userId: "guest_room_1",
        expiresAt: new Date(Date.now() + 60_000),
        revoked: false,
      });
      const guestJwt = jwt.sign(
        { sub: "guest_room_1", sid: guestSid, isGuest: true, isRoomGuest: true },
        config.JWT_SECRET,
      );

      const guestSocket = connect(url, {
        auth: { token: guestJwt },
        transports: ["websocket"],
        reconnection: false,
      });

      try {
        await once(guestSocket, "connect");
        guestSocket.emit("join-trip", { tripId, userName: "Aarav" });
        await once(guestSocket, "presence-update");

        const msgPromise = once(guestSocket, "trip-mutation");
        const fullTrip = await TripModel.findById(tripId);
        socketService.broadcastMutation(tripId, {
          type: "trip-updated",
          data: fullTrip?.toJSON(),
        });

        const received = await msgPromise;
        expect(received).toBeTruthy();
        assertNoEmailsAnywhere(received.data);
        expect(received.data.expenses).toBeUndefined();
        expect(received.data.budget).toBeUndefined();
        expect(received.data.notes).toBeUndefined();
        expect(received.data.inviteToken).toBeUndefined();
        expect(received.data.itinerary?.[0]?.activities?.[0]?.userVotes).toBeUndefined();
      } finally {
        guestSocket.disconnect();
        await new Promise((r) => server.close(r));
      }
    });
  });

  describe("6. A friend with an account who joined by invite can only read the room", () => {
    // The same person, first as an invite viewer and then as an editor, so a
    // refusal is proven to come from the role and not from a broken request.
    async function seedFriend() {
      const { tripId, ownerId } = await seedTripWithMembers();
      const { token } = await createAuthedSession({ id: "acct_friend", firstName: "Diya" });
      await TripModel.updateOne(
        { _id: tripId },
        {
          $push: { collaborators: { userId: "acct_friend", role: "viewer", joinedVia: "invite" } },
        },
      );
      const entry = await JournalEntryModel.create({
        userId: ownerId,
        tripId,
        title: "Private diary",
        content: "Secret",
        photos: ["data:image/png;base64,iVBORw0KGgo="],
      } as any);
      const list = await PackingListModel.create({
        userId: ownerId,
        tripId,
        name: "Owner's list",
        season: "all",
        items: [{ name: "Medicine", quantity: 1, packed: false }],
      } as any);
      const promote = () =>
        TripModel.updateOne(
          { _id: tripId, "collaborators.userId": "acct_friend" },
          { $set: { "collaborators.$.role": "editor" } },
        );
      return { tripId, token, entryId: String(entry._id), listId: String(list._id), promote };
    }

    const reads: Array<[string, (s: any) => string]> = [
      ["the trip's journal", (s) => `/api/v1/journal?tripId=${s.tripId}`],
      ["one journal entry", (s) => `/api/v1/journal/${s.entryId}`],
      ["a journal photo", (s) => `/api/v1/journal/${s.entryId}/photos/0`],
      ["the trip's packing list", (s) => `/api/v1/packing-lists?tripId=${s.tripId}`],
      ["the budget forecast", (s) => `/api/v1/trips/${s.tripId}/budget-forecast`],
    ];
    for (const [what, path] of reads) {
      it(`refuses ${what} to an invite viewer and allows an editor`, async () => {
        const s = await seedFriend();
        const get = () => request(app).get(path(s)).set("Authorization", `Bearer ${s.token}`);
        expect([403, 404]).toContain((await get()).status);
        await s.promote();
        expect((await get()).status).toBe(200);
      });
    }

    it("the forecast reads a stored trip's expenses", async () => {
      const s = await seedFriend();
      await s.promote();
      await TripModel.updateOne(
        { _id: s.tripId },
        {
          $set: {
            currency: "INR",
            itinerary: [],
            expenses: [{ amount: 700, currency: "INR", category: "Food", description: "Lunch" }],
          },
          $unset: { transitEstimate: "", costBreakdown: "" },
        },
      );
      const res = await request(app)
        .get(`/api/v1/trips/${s.tripId}/budget-forecast`)
        .set("Authorization", `Bearer ${s.token}`);
      expect(res.body.estimatedFinalCost).toBe(700);
    });

    it("leaves the trip's packing list out of an invite viewer's own lists", async () => {
      const s = await seedFriend();
      const get = () =>
        request(app).get("/api/v1/packing-lists").set("Authorization", `Bearer ${s.token}`);
      expect((await get()).body).toEqual([]);
      await s.promote();
      expect((await get()).body).toHaveLength(1);
    });

    it("refuses an invite viewer a copy of the packing list", async () => {
      const s = await seedFriend();
      const copy = () =>
        request(app)
          .post(`/api/v1/packing-lists/${s.listId}/duplicate`)
          .set("Authorization", `Bearer ${s.token}`);
      expect((await copy()).status).toBe(403);
      await s.promote();
      expect((await copy()).status).toBe(201);
    });

    it("gives Atlas nothing about the trip for an invite viewer, and no vote keys for anyone", async () => {
      const s = await seedFriend();
      expect((await tripHandler({ tripId: s.tripId }, "acct_friend")).success).toBe(false);
      await s.promote();
      const seen = await tripHandler({ tripId: s.tripId }, "acct_friend");
      expect(seen.success).toBe(true);
      expect(JSON.stringify(seen.data)).not.toContain("userVotes");
    });
  });

  describe("5. Socket.io deny-by-default, live role updates, notifications, and email-ID leave", () => {
    async function connectSocketFor(userId: string, tripId: string, isRoomGuest: boolean) {
      const server = http.createServer();
      socketService.init(server);
      await new Promise<void>((r) => server.listen(0, () => r()));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      const sid = `sock_${userId}_${Date.now()}`;
      await SessionModel.create({
        sessionId: sid,
        tokenHash: sid,
        userId,
        expiresAt: new Date(Date.now() + 60_000),
        revoked: false,
      });
      const token = jwt.sign(
        { sub: userId, sid, isGuest: isRoomGuest, isRoomGuest },
        config.JWT_SECRET,
      );
      const sock = connect(url, {
        auth: { token },
        transports: ["websocket"],
        reconnection: false,
      });
      await once(sock, "connect");
      sock.emit("join-trip", { tripId, userName: userId });
      await once(sock, "presence-update");
      return { server, sock };
    }

    it("shows a guest who is here without anyone's account email", async () => {
      const { tripId } = await seedTripWithMembers();
      const { server, sock } = await connectSocketFor("google-friend@example.com", tripId, false);
      const address = (server.address() as AddressInfo).port;
      const { token } = await createAuthedSession({
        id: "guest_room_2",
        firstName: "Zoya",
        isGuest: true,
        isRoomGuest: true,
      });
      await TripModel.updateOne(
        { _id: tripId },
        {
          $push: { collaborators: { userId: "guest_room_2", role: "viewer", joinedVia: "invite" } },
        },
      );
      const guest = connect(`http://127.0.0.1:${address}`, {
        auth: { token },
        transports: ["websocket"],
        reconnection: false,
      });
      try {
        await once(guest, "connect");
        guest.emit("join-trip", { tripId });
        const members = await once(guest, "presence-update");
        expect(members).toHaveLength(2);
        assertNoEmailsAnywhere(members);

        const mutation = once(guest, "trip-mutation", 1000);
        socketService.broadcastMutation(tripId, {
          type: "trip-updated",
          actorId: "google-friend@example.com",
          data: await TripModel.findById(tripId),
        });
        const got = await mutation;
        expect(got?.data?.destination).toBe("Goa");
        assertNoEmailsAnywhere(got);
      } finally {
        guest.disconnect();
        sock.disconnect();
        await new Promise((r) => server.close(r));
      }
    });

    const blockedEvents = [
      "expenses-updated",
      "trip-refreshed",
      "packing-updated",
      "journal-created",
      "recap-generated",
      "made-up-future-event",
    ];

    for (const evType of blockedEvents) {
      it(`blocks '${evType}' over Socket.io for invite-joined viewer (even with isRoomGuest=false)`, async () => {
        const { tripId } = await seedTripWithMembers();
        const { server, sock } = await connectSocketFor("google-friend@example.com", tripId, false);
        try {
          const got = once(sock, "trip-mutation", 400);
          socketService.broadcastMutation(tripId, { type: evType, data: { secret: 123 } });
          expect(await got).toBeNull();
        } finally {
          sock.disconnect();
          await new Promise((r) => server.close(r));
        }
      });
    }

    it("blocks 'atlas-thinking' over Socket.io for room guests and invite-joined viewers", async () => {
      const { tripId } = await seedTripWithMembers();
      const { server, sock } = await connectSocketFor("google-friend@example.com", tripId, false);
      try {
        const got = once(sock, "atlas-thinking", 400);
        socketService.broadcastAtlasThinking(tripId, true);
        expect(await got).toBeNull();
      } finally {
        sock.disconnect();
        await new Promise((r) => server.close(r));
      }
    });

    it("applies role upgrade and removal on Socket.io without reconnecting", async () => {
      const { tripId } = await seedTripWithMembers();
      const { server, sock } = await connectSocketFor("google-friend@example.com", tripId, false);
      try {
        // Initially viewer -> blocked from expenses-updated
        const blocked = once(sock, "trip-mutation", 300);
        socketService.broadcastMutation(tripId, { type: "expenses-updated", data: [] });
        expect(await blocked).toBeNull();

        // Owner upgrades member to editor in DB (no reconnect)
        await TripModel.updateOne(
          { _id: tripId, "collaborators.userId": "google-friend@example.com" },
          { $set: { "collaborators.$.role": "editor" } },
        );
        const allowed = once(sock, "trip-mutation", 500);
        socketService.broadcastMutation(tripId, { type: "expenses-updated", data: [] });
        expect(await allowed).toBeTruthy();

        // Owner removes member in DB (no reconnect)
        await TripModel.updateOne(
          { _id: tripId },
          { $pull: { collaborators: { userId: "google-friend@example.com" } } },
        );
        const afterRemove = once(sock, "trip-mutation", 300);
        socketService.broadcastMutation(tripId, {
          type: "trip-updated",
          data: { destination: "Goa" },
        });
        expect(await afterRemove).toBeNull();
      } finally {
        sock.disconnect();
        await new Promise((r) => server.close(r));
      }
    });

    it("blocks expense, journal, and packing notifications for invite-joined viewers and room guests", async () => {
      const { tripId, ownerId } = await seedTripWithMembers();
      const trip = await TripModel.findById(tripId).lean();

      await notifyTripParticipants(trip as any, ownerId, {
        type: "expense-added",
        title: "New expense",
        message: "₹5,000 for hotel",
      });
      await notifyTripParticipants(trip as any, ownerId, {
        type: "journal-added",
        title: "New journal entry",
        message: "Private diary note",
      });
      await notifyTripParticipants(trip as any, ownerId, {
        type: "packing-updated",
        title: "Packing updated",
        message: "Added passport",
      });

      const guestNotifs = await NotificationModel.find({
        userId: { $in: ["guest_room_1", "google-friend@example.com"] },
      }).lean();
      expect(guestNotifs.length).toBe(0);
    });

    it("allows an invite-joined user with an email-based ID to leave using their sanitized member_<hash> ID", async () => {
      const { tripId, googleInviteToken } = await seedTripWithMembers();
      const cols = await request(app)
        .get(`/api/v1/trips/${tripId}/collaborators`)
        .set("Authorization", `Bearer ${googleInviteToken}`);
      expect(cols.status).toBe(200);
      const selfEntry = cols.body.find((c: any) => c.isSelf);
      expect(selfEntry).toBeDefined();
      expect(selfEntry.userId.id).toMatch(/^member_/);

      const leaveRes = await request(app)
        .delete(`/api/v1/trips/${tripId}/collaborators/${selfEntry.userId.id}`)
        .set("Authorization", `Bearer ${googleInviteToken}`);
      expect(leaveRes.status).toBe(200);

      const refreshed = await TripModel.findById(tripId).lean();
      expect(
        (refreshed as any).collaborators.some((c: any) => c.userId === "google-friend@example.com"),
      ).toBe(false);
    });
  });
});
