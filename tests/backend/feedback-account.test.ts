/** @vitest-environment node */
import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { createUser } from "../helpers/factories";
import { FeedbackModel } from "@shared/schema";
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

it("keeps signed-in feedback with the account, and deletes it with the account", async () => {
  const me = await person();
  const sent = await me.call("post", "/feedback").send({
    type: "bug",
    category: "other",
    subject: "A thing",
    description: "It did not work when I tried it.",
    email: me.details.email,
  });
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
  expect((await me.call("get", "/feedback/mine")).body).toHaveLength(1);
  await me.call("post", "/auth/delete-account").send({ password: me.details.password });
  expect(await FeedbackModel.countDocuments({ email: me.details.email })).toBe(0);
});
