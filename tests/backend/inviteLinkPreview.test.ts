/** @vitest-environment node */
import fs from "fs";
import express from "express";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { createTrip } from "../helpers/factories";
import { TripModel, UserModel } from "@shared/schema";
import { HAND_PICKED } from "@shared/handPicked";
import { withInvitePreview } from "../../server/utils/openGraph";
import { serveStatic } from "../../server/vite";

const PAGE = `<html><head><title>TripMate</title>
<meta name="description" content="x" /></head><body></body></html>`;
const ORIGIN = "https://trip.example";

describe("link previews for invites", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => await clearDB());

  async function seed(extra: Record<string, unknown> = {}) {
    await UserModel.create({
      _id: "og_owner",
      email: "og@example.com",
      firstName: "Ananya",
      lastName: "Surname",
    } as any);
    await TripModel.create({
      ...createTrip("og_owner"),
      userId: "og_owner",
      destination: "Goa, India",
      days: 3,
      startDate: new Date("2027-01-15"),
      endDate: new Date("2027-01-17"),
      budget: 32000,
      notes: "Hostel lock 4455",
      inviteToken: "tokentoken12",
      inviteEnabled: true,
      ...extra,
    });
  }
  const render = (path: string) => withInvitePreview(PAGE, path, ORIGIN);

  it("shows the place, dates and owner's first name", async () => {
    await seed();
    const html = await render("/join/tokentoken12");
    expect(html).toContain('property="og:title" content="Goa, India with Ananya. Are you in?"');
    expect(html).toContain("15 to 17 January, 3 days.");
    expect(html).toContain('property="og:image" content="https://trip.example/og/goa-v3.jpg"');
    expect(html).toContain("<title>Goa, India with Ananya. Are you in?</title>");
  });

  it.each([
    ...HAND_PICKED.map((p) => [p, p]),
    ["Puducherry, India", "pondicherry"],
    ["Hampi", "trip"],
    ["Hyderabad, Pakistan", "trip"],
  ])("points %s at the %s card, and it exists", async (place, card) => {
    await seed({ destination: place });
    const file = /\/og\/([\w-]+\.jpg)"/.exec(await render("/join/tokentoken12"))?.[1];
    expect(file).toMatch(new RegExp(`^${card}-v\\d\\.jpg$`));
    expect(fs.existsSync(`client/public/og/${file}`)).toBe(true);
  });

  it("says nothing the public invite preview doesn't", async () => {
    await seed();
    const html = await render("/join/tokentoken12");
    for (const secret of ["Surname", "og@example.com", "32000", "4455"])
      expect(html).not.toContain(secret);
  });

  it("escapes what people type into a destination", async () => {
    await seed({ destination: `"><script>alert(1)</script> $& ` });
    const html = await render("/join/tokentoken12");
    expect(html).not.toContain("<script>");
    expect(html).toContain("$&#38;");
  });

  it.each([
    ["disabled", { inviteEnabled: false }],
    ["expired", { inviteExpiresAt: new Date(Date.now() - 1000) }],
  ])("keeps a %s invite's trip private", async (_name, extra) => {
    await seed(extra);
    const html = await render("/join/tokentoken12");
    expect(html).toContain("You&#39;re invited to a trip");
    expect(html).not.toContain("Goa");
    expect(html).not.toContain("Ananya");
  });

  it("gives unknown and malformed links the plain card, and other pages nothing", async () => {
    await seed();
    expect(await render("/join/nope99")).toContain("You&#39;re invited to a trip");
    expect(await render("/join/%7B%22$ne%22:1%7D")).toContain("You&#39;re invited to a trip");
    expect(await render("/app/home")).toBe(PAGE);
  });

  it("is served by the production route, uncached", async () => {
    await seed();
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs.promises, "readFile").mockResolvedValue(PAGE);
    try {
      const app = express();
      serveStatic(app);
      const res = await request(app).get("/join/tokentoken12").set("Host", "trip.example");
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toContain("no-store");
      expect(res.text).toContain("Goa, India with Ananya. Are you in?");
      expect(res.text).toContain("http://trip.example/og/goa-v3.jpg");
    } finally {
      vi.restoreAllMocks();
    }
  });
});
