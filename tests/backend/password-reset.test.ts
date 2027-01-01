/** @vitest-environment node */
import { afterAll, beforeAll, expect, it } from "vitest";
import crypto from "crypto";
import request from "supertest";
import { app } from "../../server/index";
import { createUser } from "../helpers/factories";
import { UserModel } from "@shared/schema";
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

it("lets someone sign in after a reset, even if the account was locked", async () => {
  const me = await person();
  await UserModel.updateOne(
    { _id: me.id },
    {
      lockUntil: new Date(Date.now() + 600_000),
      failedLoginAttempts: 4,
      resetPasswordToken: crypto.createHash("sha256").update("link").digest("hex"),
      resetPasswordExpires: new Date(Date.now() + 600_000),
    },
  );
  const reset = await request(app)
    .post("/api/v1/auth/reset-password")
    .send({ token: "link", password: "BrandNew!234" });
  expect(reset.status).toBe(200);
  const inAgain = await request(app)
    .post("/api/v1/auth/signin")
    .send({ email: me.details.email, password: "BrandNew!234" });
  expect(inAgain.status).toBe(200);
});
