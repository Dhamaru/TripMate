/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";
import { TripModel } from "@shared/schema";

describe("Step B: Join Before Login (TDD Red Phase)", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  async function seedInviteTrip() {
    const ownerRes = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "owner-join@example.com", firstName: "Owner" }));
    const ownerId = ownerRes.body.user.id;
    const ownerToken = ownerRes.body.token;

    const tripRes = await request(app)
      .post("/api/v1/trips")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send(createTrip(ownerId));
    const tripId = tripRes.body.id;

    const invRes = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({});

    return {
      tripId,
      ownerId,
      ownerToken,
      inviteToken: invRes.body.inviteToken as string,
    };
  }

  it("joins by nickname (2-24 chars) without signing in and validates length", async () => {
    const { tripId, inviteToken } = await seedInviteTrip();

    const tooShort = await request(app)
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .send({ displayName: "A", over18: true, agreed: true });
    expect(tooShort.status).toBe(400);

    const tooLong = await request(app)
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .send({ displayName: "A".repeat(25), over18: true, agreed: true });
    expect(tooLong.status).toBe(400);

    const joined = await request(app)
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .send({ displayName: "Rohan", over18: true, agreed: true });
    expect(joined.status).toBe(200);
    expect(joined.body.tripId).toBe(tripId);
    expect(joined.body.user.firstName).toBe("Rohan");
    expect(joined.body.user.isRoomGuest).toBe(true);
    expect(joined.headers["set-cookie"]).toBeDefined();
    expect(joined.headers["ratelimit-limit"]).toBeDefined();
  });

  it("marks signed-in and Continue-as-guest users as joinedVia=invite, and preserves existing member roles", async () => {
    const { tripId, ownerToken, inviteToken } = await seedInviteTrip();

    const signedRes = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "signed@example.com", firstName: "Signed" }));
    const guestRes = await request(app)
      .post("/api/v1/auth/guest")
      .send({ over18: true, agreed: true });
    const existingEdRes = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "ed@example.com", firstName: "Ed" }));

    await TripModel.updateOne(
      { _id: tripId },
      {
        $push: {
          collaborators: { userId: existingEdRes.body.user.id, role: "editor", joinedVia: "email" },
        },
      },
    );

    await request(app)
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .set("Authorization", `Bearer ${signedRes.body.token}`)
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .set("Authorization", `Bearer ${guestRes.body.token}`)
      .send({})
      .expect(200);

    await request(app)
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .set("Authorization", `Bearer ${existingEdRes.body.token}`)
      .send({})
      .expect(200);

    const trip = await TripModel.findById(tripId).lean();
    const cols = (trip as any).collaborators;
    expect(cols.find((c: any) => c.userId === signedRes.body.user.id)?.joinedVia).toBe("invite");
    expect(cols.find((c: any) => c.userId === guestRes.body.user.id)?.joinedVia).toBe("invite");
    const ed = cols.find((c: any) => c.userId === existingEdRes.body.user.id);
    expect(ed?.role).toBe("editor");
    expect(ed?.joinedVia).toBe("email");
  });

  it("tells only people already on the trip which trip an invite opens", async () => {
    const { tripId, inviteToken, ownerToken } = await seedInviteTrip();
    const url = `/api/v1/trips/invite/${inviteToken}`;
    const guest = request.agent(app);
    await guest
      .post(`${url}/join`)
      .send({ displayName: "Rohan", over18: true, agreed: true })
      .expect(200);
    expect((await guest.get(url)).body.tripId).toBe(tripId);

    expect((await request(app).get(url)).body).not.toHaveProperty("tripId");
    const stranger = await request(app)
      .post("/api/v1/auth/signup")
      .send(createUser({ email: "stranger@example.com" }));
    for (const token of [stranger.body.token, ownerToken]) {
      const seen = await request(app).get(url).set("Authorization", `Bearer ${token}`);
      expect(seen.status).toBe(200);
      expect(seen.body).not.toHaveProperty("tripId");
    }
    const trip = await TripModel.findById(tripId).lean();
    expect(trip?.collaborators).toHaveLength(1);
  });

  it("enforces the 20-member cap atomically", async () => {
    const { tripId, inviteToken } = await seedInviteTrip();
    const existing = Array.from({ length: 19 }, (_, i) => ({
      userId: `seed_member_${i}`,
      role: "viewer",
      joinedVia: "invite",
    }));
    await TripModel.updateOne({ _id: tripId }, { $set: { collaborators: existing } });

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/trips/invite/${inviteToken}/join`)
        .send({ displayName: "User20", over18: true, agreed: true }),
      request(app)
        .post(`/api/v1/trips/invite/${inviteToken}/join`)
        .send({ displayName: "User21", over18: true, agreed: true }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const trip = await TripModel.findById(tripId).lean();
    expect((trip as any).collaborators.length).toBe(20);
  });

  it("rejects old, expired, and disabled invite links on join", async () => {
    const { tripId, ownerToken, inviteToken } = await seedInviteTrip();

    // Rotate -> old fails
    const rotated = await request(app)
      .post(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ rotate: true });
    const oldJoin = await request(app)
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .send({ displayName: "OldLink", over18: true, agreed: true });
    expect(oldJoin.status).toBe(404);

    // Expired -> 410
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { inviteExpiresAt: new Date(Date.now() - 60_000) } },
    );
    const expJoin = await request(app)
      .post(`/api/v1/trips/invite/${rotated.body.inviteToken}/join`)
      .send({ displayName: "ExpLink", over18: true, agreed: true });
    expect(expJoin.status).toBe(410);

    // Disabled -> 404
    await TripModel.updateOne(
      { _id: tripId },
      { $set: { inviteExpiresAt: new Date(Date.now() + 86_400_000) } },
    );
    await request(app)
      .delete(`/api/v1/trips/${tripId}/invite`)
      .set("Authorization", `Bearer ${ownerToken}`);
    const disJoin = await request(app)
      .post(`/api/v1/trips/invite/${rotated.body.inviteToken}/join`)
      .send({ displayName: "DisLink", over18: true, agreed: true });
    expect(disJoin.status).toBe(404);
  });

  it("does not create duplicate members on double-tap with the same session", async () => {
    const { tripId, inviteToken } = await seedInviteTrip();
    const agent = request.agent(app);

    const first = await agent
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .send({ displayName: "Kabir", over18: true, agreed: true });
    expect(first.status).toBe(200);

    const second = await agent
      .post(`/api/v1/trips/invite/${inviteToken}/join`)
      .send({ displayName: "Kabir", over18: true, agreed: true });
    expect(second.status).toBe(200);

    const trip = await TripModel.findById(tripId).lean();
    expect((trip as any).collaborators.length).toBe(1);
  });

  it("creates only one member when two parallel join requests arrive from one unauthenticated visitor", async () => {
    const { tripId, inviteToken } = await seedInviteTrip();
    const joinRequestId = "req_double_tap_123";

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/v1/trips/invite/${inviteToken}/join`)
        .send({ displayName: "Kabir", over18: true, agreed: true, joinRequestId }),
      request(app)
        .post(`/api/v1/trips/invite/${inviteToken}/join`)
        .send({ displayName: "Kabir", over18: true, agreed: true, joinRequestId }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.body.user.id).toBe(r2.body.user.id);

    const trip = await TripModel.findById(tripId).lean();
    expect((trip as any).collaborators.length).toBe(1);
  });
});
