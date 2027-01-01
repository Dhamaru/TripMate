/** @vitest-environment node */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../../server/index";
import { createUser } from "../helpers/factories";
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

it("only looks up real map coordinates", async () => {
  const me = await person();
  const spy = vi.spyOn(globalThis, "fetch");
  const res = await me.call("get", "/reverse-geocode?lat=200&lon=2");
  expect(res.status).toBe(400);
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
});
