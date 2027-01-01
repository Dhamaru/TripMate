/** @vitest-environment node */
import { afterAll, beforeAll, expect, it } from "vitest";
import { config } from "../../server/config";
import { UsageCounterModel, takeGoogleQuota } from "../../server/services/billedQuota";
import { closeDB, connectDB } from "../helpers/db";

beforeAll(async () => await connectDB());
afterAll(async () => await closeDB());

it("counts visitors apart from people who are signed in", async () => {
  await UsageCounterModel.create({
    _id: `google:anon:${new Date().toISOString().slice(0, 10)}`,
    count: config.GOOGLE_DAILY_ANON_MAX,
    expiresAt: new Date(Date.now() + 9e7),
  });
  expect(await takeGoogleQuota()).toBe(false);
  expect(await takeGoogleQuota({ _id: "someone" })).toBe(true);
});
