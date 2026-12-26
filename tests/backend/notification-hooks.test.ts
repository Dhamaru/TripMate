/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { connectDB, closeDB } from "../helpers/db";
import { NotificationModel, onNotificationCreated } from "@shared/schema";

// Phone and desktop push hang off these two hooks, and a hook that stops
// receiving its documents fails without an error.
describe("notification hooks", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());

  const row = (userId: string) => ({ userId, type: "system", title: "Hi", message: "There" });

  it("hands over each saved notification, one at a time or in bulk", async () => {
    const seen: string[] = [];
    onNotificationCreated((doc) => seen.push(doc.userId));

    await NotificationModel.create(row("one") as any);
    await NotificationModel.insertMany([row("two"), row("three")] as any);

    expect(seen).toEqual(["one", "two", "three"]);
  });
});
