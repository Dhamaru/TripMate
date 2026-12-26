/** @vitest-environment node */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { DAYS_MAX, GROUP_MAX } from "@shared/constants";
import { SessionModel, TripModel, UserModel } from "@shared/schema";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { config } from "../../server/config";
import { app } from "../../server/index";
import { closeDB, connectDB } from "../helpers/db";
import { createTrip } from "../helpers/factories";

let auth: { Authorization: string };
beforeAll(async () => {
  await connectDB();
  await UserModel.create({ _id: "asha", email: "asha@example.com", firstName: "Asha" } as any);
  await SessionModel.create({
    sessionId: "s1",
    tokenHash: "s1",
    userId: "asha",
    expiresAt: new Date(Date.now() + 3_600_000),
    revoked: false,
  });
  const token = jwt.sign({ sub: "asha", sid: "s1" }, config.JWT_SECRET, { algorithm: "HS256" });
  auth = { Authorization: `Bearer ${token}` };
});
afterAll(closeDB);

const make = (over: object) =>
  request(app)
    .post("/api/v1/trips")
    .set(auth)
    .send({ ...createTrip("asha"), ...over });

describe("how big a new trip can be", () => {
  it.each([
    ["days", { days: DAYS_MAX + 1 }, "up to 365 days"],
    ["people", { groupSize: GROUP_MAX + 1 }, "up to 500 people"],
    [
      "planned days",
      { itinerary: Array.from({ length: DAYS_MAX + 1 }, () => ({ activities: [] })) },
      "up to 365 days",
    ],
  ])("refuses too many %s and says the limit", async (_what, over, says) => {
    const before = await TripModel.countDocuments();
    const res = await make(over);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(says);
    expect(await TripModel.countDocuments()).toBe(before);
  });

  it("allows exactly the limit", async () => {
    const res = await make({ days: DAYS_MAX, groupSize: GROUP_MAX });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ days: 365, groupSize: 500 });
  });

  it("refuses an oversized group on an imported plan before asking the AI", async () => {
    const parse = vi.spyOn(AiUtilitiesService.prototype, "parseSchedule");
    const res = await request(app)
      .post("/api/v1/trips/parse-schedule")
      .set(auth)
      .send({ scheduleText: "Day 1 Goa, Baga Beach, then Fort Aguada", groupSize: 501 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain("up to 500 people");
    expect(parse).not.toHaveBeenCalled();
  });
});
