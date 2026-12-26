/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import http from "http";
import type { AddressInfo } from "net";
import request from "supertest";
import jwt from "jsonwebtoken";
import { io as connect, type Socket } from "socket.io-client";
import { app } from "../../server/index";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";
import { TripModel, SessionModel } from "@shared/schema";
import { config } from "../../server/config";
import { socketService } from "../../server/services/SocketService";

const once = (s: Socket, ev: string, ms = 2000) =>
  new Promise<any>((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    s.once(ev, (v: any) => {
      clearTimeout(t);
      resolve(v ?? true);
    });
  });

describe("Live Vote Sync (TDD Red Phase)", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  async function seedRoom() {
    const ownerRes = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "owner-vote@example.com", firstName: "Owner" }));
    const ownerId = ownerRes.body.user.id;
    const ownerToken = ownerRes.body.token;

    const tripRes = await request(app)
      .post("/api/v1/trips")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        ...createTrip(ownerId),
        itinerary: [
          {
            day: 1,
            dayIndex: 0,
            activities: [
              { id: "act_v1", title: "Chapora Fort", time: "17:00", type: "sightseeing", votes: 0 },
            ],
          },
        ],
      });
    const tripId = tripRes.body.id;

    const inv = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});

    const g1 = await request(app)
      .post(`/api/v1/trips/invite/${inv.body.inviteToken}/join`)
      .send({ displayName: "Aarav", over18: true, agreed: true });
    const g2 = await request(app)
      .post(`/api/v1/trips/invite/${inv.body.inviteToken}/join`)
      .send({ displayName: "Diya", over18: true, agreed: true });

    // Extract session cookies for supertest requests
    const g1Cookie = g1.headers["set-cookie"]?.[0] || "";
    const g2Cookie = g2.headers["set-cookie"]?.[0] || "";

    return { tripId, ownerId, ownerToken, g1Cookie, g2Cookie, g1Id: g1.body.user.id };
  }

  it("returns each user's own myVote on GET /api/v1/trips/:id so highlight survives reload", async () => {
    const { tripId, ownerToken, g1Cookie } = await seedRoom();

    await request(app)
      .post(`/api/v1/trips/${tripId}/itinerary/vote`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ dayIndex: 0, activityId: "act_v1", vote: 1 })
      .expect(200);

    await request(app)
      .post(`/api/v1/trips/${tripId}/itinerary/vote`)
      .set("Cookie", g1Cookie)
      .send({ dayIndex: 0, activityId: "act_v1", vote: -1 })
      .expect(200);

    // Reload for owner -> myVote === 1
    const ownerGet = await request(app)
      .get(`/api/v1/trips/${tripId}`)
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(ownerGet.body.itinerary[0].activities[0].myVote).toBe(1);

    // Reload for guest -> myVote === -1
    const guestGet = await request(app).get(`/api/v1/trips/${tripId}`).set("Cookie", g1Cookie);
    expect(guestGet.body.itinerary[0].activities[0].myVote).toBe(-1);
  });

  it("keeps both simultaneous votes when two members vote at the exact same time", async () => {
    const { tripId, g1Cookie, g2Cookie } = await seedRoom();

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/trips/${tripId}/itinerary/vote`)
        .set("Cookie", g1Cookie)
        .send({ dayIndex: 0, activityId: "act_v1", vote: 1 }),
      request(app)
        .post(`/api/v1/trips/${tripId}/itinerary/vote`)
        .set("Cookie", g2Cookie)
        .send({ dayIndex: 0, activityId: "act_v1", vote: 1 }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const trip = await TripModel.findById(tripId).lean();
    expect((trip as any).itinerary[0].activities[0].votes).toBe(2);
  });

  it("broadcasts sanitized itinerary-updated over Socket.io when a member votes", async () => {
    const { tripId, ownerToken, g1Id } = await seedRoom();

    const server = http.createServer();
    socketService.init(server);
    await new Promise<void>((r) => server.listen(0, () => r()));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    await SessionModel.create({
      sessionId: "sock_g1",
      tokenHash: "sock_g1",
      userId: g1Id,
      expiresAt: new Date(Date.now() + 60_000),
      revoked: false,
    });
    const g1Jwt = jwt.sign(
      { sub: g1Id, sid: "sock_g1", isGuest: true, isRoomGuest: true },
      config.JWT_SECRET,
    );

    const sock = connect(url, {
      auth: { token: g1Jwt },
      transports: ["websocket"],
      reconnection: false,
    });
    try {
      await once(sock, "connect");
      sock.emit("join-trip", { tripId, userName: "Aarav" });
      await once(sock, "presence-update");

      const mutPromise = new Promise<any>((resolve) => {
        const t = setTimeout(() => resolve(null), 1500);
        const handler = (v: any) => {
          if (v?.type === "itinerary-updated") {
            clearTimeout(t);
            sock.off("trip-mutation", handler);
            resolve(v);
          }
        };
        sock.on("trip-mutation", handler);
      });
      await request(app)
        .post(`/api/v1/trips/${tripId}/itinerary/vote`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ dayIndex: 0, activityId: "act_v1", vote: 1 });

      const mut = await mutPromise;
      expect(mut).toBeTruthy();
      expect(mut.type).toBe("itinerary-updated");
      expect(mut.data[0].activities[0].votes).toBe(1);
    } finally {
      sock.disconnect();
      await new Promise((r) => server.close(r));
    }
  });
});
