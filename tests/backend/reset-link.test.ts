/** @vitest-environment node */
import crypto from "crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { UserModel } from "@shared/schema";
import { closeDB, connectDB } from "../helpers/db";
import { createUser } from "../helpers/factories";

const account = createUser();
const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const link = (token: string, minutes: number) =>
  UserModel.updateOne(
    { email: account.email },
    {
      resetPasswordToken: hash(token),
      resetPasswordExpires: new Date(Date.now() + minutes * 60_000),
    },
  );
const reset = (token: string, password = "Another123!") =>
  request(app).post("/api/v1/auth/reset-password").send({ token, password });
const signIn = (password: string) =>
  request(app).post("/api/v1/auth/signin").send({ email: account.email, password });

beforeAll(async () => {
  await connectDB();
  await request(app).post("/api/v1/auth/signup").send(account);
});
afterAll(async () => await closeDB());

it("a reset link stops working once its hour is up", async () => {
  await link("a".repeat(64), -1);
  expect((await reset("a".repeat(64))).status).toBe(400);
  expect((await signIn(account.password)).status).toBe(200);
});

it("a reset link works once", async () => {
  await link("b".repeat(64), 60);
  expect((await reset("b".repeat(64))).status).toBe(200);
  expect((await signIn("Another123!")).status).toBe(200);
  expect((await reset("b".repeat(64), "Third123!")).status).toBe(400);
  expect((await signIn("Third123!")).status).toBe(401);
});
