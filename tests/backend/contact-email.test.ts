/** @vitest-environment node */
// CONTACT_EMAIL is given to free outside services. It must be optional, and
// leaving it out must never send "undefined" or message the wrong person.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { config } from "../../server/config";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { notifyFounders } from "../../server/migrations";
import { NotificationModel, UserModel } from "../../shared/schema";
import { connectDB, closeDB } from "../helpers/db";

// Keeps a developer's own .env out of the "unset" cases.
vi.mock("dotenv/config", () => ({}));

const EMAIL = "owner@example.com";

async function loadConfig(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return (await import("../../server/config")).config;
}

async function translateUrl(text: string) {
  let seen = "";
  server.use(
    http.get("https://api.mymemory.translated.net/get", ({ request }) => {
      seen = request.url;
      return HttpResponse.json({ responseData: { translatedText: "namaste" } });
    }),
  );
  await new AiUtilitiesService().translate(text, "en", "hi");
  return new URL(seen);
}

const original = config.CONTACT_EMAIL;
afterEach(() => {
  vi.unstubAllEnvs();
  config.CONTACT_EMAIL = original;
});

describe("the name we give outside services", () => {
  it("carries the contact email when set", async () => {
    const c = await loadConfig({ CONTACT_EMAIL: ` ${EMAIL} `, FRONTEND_URL: "https://x.test" });
    expect(c.USER_AGENT).toBe(`TripMate/2.0.0 (${EMAIL})`);
  });

  it.each([undefined, "", "  "])("uses the site address when the email is %j", async (value) => {
    const c = await loadConfig({ CONTACT_EMAIL: value, FRONTEND_URL: "https://x.test" });
    expect(c.USER_AGENT).toBe("TripMate/2.0.0 (https://x.test)");
  });

  it("is the bare app name when neither is set", async () => {
    const c = await loadConfig({ CONTACT_EMAIL: undefined, FRONTEND_URL: undefined });
    expect(c.USER_AGENT).toBe("TripMate/2.0.0");
  });
});

describe("the free translation fallback", () => {
  it("sends the email when set", async () => {
    config.CONTACT_EMAIL = EMAIL;
    expect((await translateUrl("hello one")).searchParams.get("de")).toBe(EMAIL);
  });

  it("still translates, without the parameter, when unset", async () => {
    config.CONTACT_EMAIL = undefined;
    const url = await translateUrl("hello two");
    expect(url.searchParams.get("q")).toBe("hello two");
    expect(url.searchParams.has("de")).toBe(false);
  });
});

describe("the one-time founders note", () => {
  beforeAll(connectDB);
  afterAll(closeDB);

  it("messages nobody when unset, and only the owner when set", async () => {
    await UserModel.create({ _id: "owner-1", email: EMAIL, firstName: "Asha" });

    config.CONTACT_EMAIL = undefined;
    await notifyFounders();
    expect(await NotificationModel.countDocuments()).toBe(0);

    config.CONTACT_EMAIL = EMAIL;
    await notifyFounders();
    const sent = await NotificationModel.find().lean();
    expect(sent.map((n: any) => String(n.userId))).toEqual(["owner-1"]);
  });
});
