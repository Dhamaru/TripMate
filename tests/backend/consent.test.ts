/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { UserModel } from "@shared/schema";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";

vi.mock("../../server/config", async (original) => {
  const real = await original<typeof import("../../server/config")>();
  return {
    ...real,
    config: { ...real.config, GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test" },
  };
});

const { app } = await import("../../server/index");

describe("18 or over, and agreed", () => {
  let token: string;
  let owner: Record<string, string>;

  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => {
    await clearDB();
    const r = await request(app).post("/api/v1/auth/signup").send(createUser());
    owner = { Authorization: `Bearer ${r.body.token}` };
    const trip = await request(app)
      .post("/api/v1/trips")
      .set(owner)
      .send(createTrip(r.body.user.id));
    token = (await request(app).post(`/api/v1/trips/${trip.body.id}/invite`).set(owner).send({}))
      .body.inviteToken;
  });

  const ways: [string, () => string, object][] = [
    ["sign up", () => "/api/v1/auth/signup", createUser({ email: "new@example.com" })],
    ["guest entry", () => "/api/v1/auth/guest", {}],
    ["nickname join", () => `/api/v1/trips/invite/${token}/join`, { displayName: "Ravi" }],
  ];
  it.each(ways)("%s needs both, and keeps when", async (_name, url, body) => {
    const before = await UserModel.countDocuments();
    for (const ticks of [
      { over18: undefined, agreed: undefined },
      { over18: true, agreed: undefined },
      { over18: undefined, agreed: true },
      { over18: "true", agreed: "true" },
    ]) {
      const r = await request(app)
        .post(url())
        .send({ ...body, ...ticks });
      expect(r.status).toBe(400);
    }
    expect(await UserModel.countDocuments()).toBe(before);
    const ok = await request(app)
      .post(url())
      .send({ ...body, over18: true, agreed: true });
    expect(ok.status).toBeLessThan(300);
    expect(await UserModel.countDocuments({ agreedAt: { $type: "date" } })).toBe(before + 1);
  });

  it("asks nothing more of someone with an account who joins", async () => {
    const r = await request(app).post(`/api/v1/trips/invite/${token}/join`).set(owner).send({});
    expect(r.status).toBe(200);
  });

  it("goes to Google only once both are ticked", async () => {
    const no = await request(app).get("/api/v1/auth/google");
    expect(no.headers.location).toBe("/signin?error=consent");
    const yes = await request(app).get("/api/v1/auth/google?agreed=1");
    expect(yes.headers["set-cookie"].join()).toContain("-agreed");
    const linking = await request(app).get("/api/v1/auth/google").set(owner);
    expect(linking.headers.location).not.toBe("/signin?error=consent");
  });
});
