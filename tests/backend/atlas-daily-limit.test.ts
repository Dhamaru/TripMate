/** @vitest-environment node */
import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { createUser } from "../helpers/factories";
import { config } from "../../server/config";
import { UsageCounterModel } from "../../server/services/billedQuota";
import { closeDB, connectDB } from "../helpers/db";

const person = async () => {
  const details = createUser();
  const { body } = await request(app).post("/api/v1/auth/signup").send(details);
  const call = (method: "get" | "post" | "put" | "delete", path: string) =>
    request(app)[method](`/api/v1${path}`).set("Authorization", `Bearer ${body.token}`);
  return { id: String(body.user.id), details, call };
};

beforeAll(async () => await connectDB());
afterAll(async () => await closeDB());

it("gives each account its own daily share of Atlas", async () => {
  const [me, friend] = [await person(), await person()];
  await UsageCounterModel.create({
    _id: `ai:user:${me.id}:${new Date().toISOString().slice(0, 10)}`,
    count: config.AI_DAILY_USER_MAX,
    expiresAt: new Date(Date.now() + 9e7),
  });
  const ask = (who: typeof me) => who.call("post", "/journal/augment").send({ text: "x" });
  const res = await ask(me);
  expect(res.status).toBe(429);
  expect(res.body.error).toContain("today's limit for Atlas");
  expect((await ask(friend)).status).not.toBe(429);
});
