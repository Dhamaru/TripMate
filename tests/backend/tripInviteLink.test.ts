/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";
import { TripModel, UserModel, SessionModel } from "@shared/schema";
import logger from "../../server/logger";
import jwt from "jsonwebtoken";
import { config } from "../../server/config";

describe("Step A: Shareable Invite Link (TDD Red Phase)", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  async function seedTrip() {
    const ownerRes = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "owner-invite@example.com", firstName: "Owner" }));
    const ownerId = ownerRes.body.user.id;
    const ownerToken = ownerRes.body.token;

    const editorRes = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "editor-invite@example.com", firstName: "Editor" }));
    const editorId = editorRes.body.user.id;
    const editorToken = editorRes.body.token;

    await UserModel.create({
      _id: "guest_room_a1",
      firstName: "Aarav",
      isGuest: true,
      isRoomGuest: true,
    } as any);
    await SessionModel.create({
      sessionId: "sid_a1",
      tokenHash: "sid_a1",
      userId: "guest_room_a1",
      expiresAt: new Date(Date.now() + 60_000),
      revoked: false,
    });
    const roomGuestToken = jwt.sign(
      { sub: "guest_room_a1", sid: "sid_a1", isGuest: true, isRoomGuest: true },
      config.JWT_SECRET,
    );

    const trip = await TripModel.create({
      ...createTrip(ownerId),
      userId: ownerId,
      destination: "Goa",
      days: 3,
      groupSize: 4,
      budget: 32000,
      notes: "Secret hostel lock 4455",
      expenses: [
        {
          id: "exp_a1",
          title: "Train tickets",
          amount: 4200,
          currency: "INR",
          category: "transit",
          date: "2026-12-20",
        },
      ],
      collaborators: [
        { userId: editorId, role: "editor", joinedVia: "email" },
        { userId: "guest_room_a1", role: "viewer", joinedVia: "invite" },
      ],
      itinerary: [
        {
          day: 1,
          dayIndex: 0,
          activities: [
            {
              id: "act_a1",
              title: "Baga Beach",
              placeName: "Baga",
              time: "10:00",
              type: "nature",
              cost: 300,
              entryFee: 0,
              notes: "Private contact 9999999999",
              votes: 2,
              userVotes: { [Buffer.from(ownerId).toString("base64url")]: 1 },
            },
          ],
        },
      ],
    } as any);

    return {
      tripId: String(trip._id),
      ownerToken,
      editorToken,
      roomGuestToken,
    };
  }

  it("allows only the owner to create, regenerate, and disable the invite link", async () => {
    const { tripId, ownerToken, editorToken, roomGuestToken } = await seedTrip();

    // Non-owners blocked
    const edCreate = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${editorToken}`)
      .send({});
    expect([403, 404]).toContain(edCreate.status);

    const guestCreate = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${roomGuestToken}`)
      .send({});
    expect(guestCreate.status).toBe(403);

    // Owner creates
    const created = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});
    expect(created.status).toBe(200);
    expect(created.body.inviteToken).toBeTruthy();
    expect(created.body.inviteEnabled).toBe(true);
    expect(created.body.inviteExpiresAt).toBeTruthy();

    // Editor cannot disable
    const edDel = await request(app)
      .delete(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${editorToken}`);
    expect([403, 404]).toContain(edDel.status);

    // Owner disables
    const disabled = await request(app)
      .delete(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(disabled.status).toBe(200);
    expect(disabled.body.inviteEnabled).toBe(false);
  });

  it("fails for rotated (old), expired, and disabled tokens", async () => {
    const { tripId, ownerToken } = await seedTrip();

    const first = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});
    const oldToken = first.body.inviteToken;

    // Rotate -> old token must fail
    const rotated = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ rotate: true });
    expect(rotated.status).toBe(200);
    const newToken = rotated.body.inviteToken;
    expect(newToken).not.toBe(oldToken);

    const oldPreview = await request(app).get(`/api/v1/trips/invite/${oldToken}`);
    expect(oldPreview.status).toBe(404);

    // Expired token -> 410
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { inviteExpiresAt: new Date(Date.now() - 60_000) } },
    );
    const expiredPreview = await request(app).get(`/api/v1/trips/invite/${newToken}`);
    expect(expiredPreview.status).toBe(410);

    // Restore expiry, then disable -> 404
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { inviteExpiresAt: new Date(Date.now() + 86_400_000) } },
    );
    await request(app)
      .delete(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`);
    const disabledPreview = await request(app).get(`/api/v1/trips/invite/${newToken}`);
    expect(disabledPreview.status).toBe(404);
  });

  it("returns only an explicit allowlist on public preview (no emails, member IDs, expenses, budget, notes, or token)", async () => {
    const { tripId, ownerToken } = await seedTrip();
    const created = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});
    const token = created.body.inviteToken;

    const preview = await request(app).get(`/api/v1/trips/invite/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.destination).toBe("Goa");
    expect(preview.body.days).toBe(3);
    expect(preview.body.memberCount).toBe(3); // owner + 2 collaborators
    expect(preview.body.memberNames).toEqual(["Owner", "Editor", "Aarav"]);
    expect(preview.body.itinerary?.[0]?.activities?.[0]).toEqual({
      id: "act_a1",
      title: "Baga Beach",
      placeName: "Baga",
      time: "10:00",
      type: "nature",
      votes: 2,
    });

    const serialized = JSON.stringify(preview.body);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(preview.body.userId).toBeUndefined();
    expect(preview.body.collaborators).toBeUndefined();
    expect(preview.body.expenses).toBeUndefined();
    expect(preview.body.budget).toBeUndefined();
    expect(preview.body.notes).toBeUndefined();
    expect(preview.body.inviteToken).toBeUndefined();
  });

  it("sends a Wikipedia photo with its credit, and no other kind of photo", async () => {
    const { tripId, ownerToken } = await seedTrip();
    const created = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});
    const imageCredit = {
      author: "Tana",
      license: "CC BY-SA 4.0",
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Goa.jpg",
    };
    const wikipedia = "https://thumb.wikimedia.org/goa.jpg";
    const preview = async (image: object) => {
      await TripModel.updateOne({ _id: tripId }, { $set: { imageCaption: "Secret", ...image } });
      return (await request(app).get(`/api/v1/trips/invite/${created.body.inviteToken}`)).body;
    };

    const shown = await preview({ imageUrl: wikipedia, imageCredit });
    expect(shown.imageUrl).toBe(wikipedia);
    expect(shown.imageCredit).toEqual(imageCredit);
    expect(shown.imageCaption).toBeUndefined();

    for (const image of [
      { imageUrl: "/api/v1/places/photo?placeId=abc", imageCredit },
      { imageUrl: "https://upload.wikimedia.org.example.com/x.jpg", imageCredit },
      { imageUrl: wikipedia, imageCredit: null },
    ]) {
      const hidden = await preview(image);
      expect(hidden.imageUrl).toBeUndefined();
      expect(hidden.imageCredit).toBeUndefined();
    }
  });

  it("applies rate-limit headers to the invite preview endpoint", async () => {
    const { tripId, ownerToken } = await seedTrip();
    const created = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});

    const preview = await request(app).get(`/api/v1/trips/invite/${created.body.inviteToken}`);
    expect(preview.status).toBe(200);
    expect(preview.headers["ratelimit-limit"]).toBeDefined();
  });

  it("never logs the invite token or exposes it to non-owners (including editors)", async () => {
    const { tripId, ownerToken, editorToken } = await seedTrip();
    const created = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});
    const token = created.body.inviteToken;

    const infoSpy = vi.spyOn(logger, "info");
    await request(app).get(`/api/v1/trips/invite/${token}`);
    await request(app).get(`/join/${token}`);
    const loggedText = infoSpy.mock.calls.map((c) => JSON.stringify(c)).join("\n");
    infoSpy.mockRestore();
    expect(loggedText).not.toContain(token);

    // Editor (non-owner) must NOT see inviteToken in getTrip or getTrips
    const edTrip = await request(app)
      .get(`/api/v1/trips/${tripId}`)
      .set("Authorization", `Bearer ${editorToken}`);
    expect(edTrip.status).toBe(200);
    expect(edTrip.body.inviteToken).toBeUndefined();

    const edTrips = await request(app)
      .get("/api/v1/trips")
      .set("Authorization", `Bearer ${editorToken}`);
    expect(edTrips.status).toBe(200);
    expect(edTrips.body[0].inviteToken).toBeUndefined();
  });
});
