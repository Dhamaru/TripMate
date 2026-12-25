/** @vitest-environment node */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTransport, close } from "@sentry/node";
import {
  flushErrors,
  reportBrowserCrash,
  reportError,
  scrub,
  startErrorReporting,
} from "../../server/services/errorReporting";
import { pagePattern } from "@shared/pagePattern";

let sent: string[] = [];
const start = () =>
  startErrorReporting("https://abc@o1.ingest.sentry.io/2", {
    transport: (o) =>
      createTransport(o, async (r) => {
        sent.push(typeof r.body === "string" ? r.body : new TextDecoder().decode(r.body));
        return { statusCode: 200 };
      }),
  });

describe("Error reporting", () => {
  beforeEach(() => {
    sent = [];
  });
  afterAll(async () => void (await close()));

  it("sends nothing until it's set up", async () => {
    await startErrorReporting("");
    reportError(new Error("quiet"));
    await flushErrors();
    expect(sent).toEqual([]);
  });

  it("sends the error, where it happened and nothing about a person", async () => {
    await start();
    const err: any = new Error(
      'E11000 dup key: { email: "asha.k@realmail.in" } at https://x.in/join/Ab3dEf6hIj9k?k=1 for value "Asha Kumar"',
    );
    err.user = { email: "asha.k@realmail.in" };
    err.cause = new Error("asha.k@realmail.in");
    reportError(err, "/api/v1/trips/6b2d54238044f78ac7df7d7b/expenses?q=asha");
    await flushErrors();
    expect(sent).toHaveLength(1);
    const all = sent[0];
    for (const secret of [
      "asha",
      "Asha",
      "realmail",
      "Ab3dEf6hIj9k",
      "6b2d5423",
      "ip_address",
      "server_name",
    ])
      expect(all, secret).not.toContain(secret);
    const event = JSON.parse(all.split("\n")[2]);
    expect(event.tags).toEqual({ where: "server", page: "/api/v1/trips/:id/expenses" });
    expect(event.exception.values).toHaveLength(1);
    expect(event.exception.values[0].stacktrace.frames.length).toBeGreaterThan(1);
    expect(Object.keys(event)).not.toEqual(expect.arrayContaining(["user"]));
    for (const k of ["user", "request", "breadcrumbs", "contexts", "extra"])
      expect(event).not.toHaveProperty(k);
  });

  it("passes on browser crashes with their stack, up to an hourly limit", async () => {
    await start();
    for (let i = 0; i < 30; i++)
      reportBrowserCrash({
        error: `Cannot read properties of undefined (reading 'days') ${"x".repeat(i)}`,
        stack: `TypeError: no\n    at Room${i} (https://tripmate.example/assets/GuestRoom-a1.js:1:${i + 5})`,
        page: "/join/Ab3dEf6hIj9k",
      });
    await flushErrors();
    expect(sent).toHaveLength(20);
    const event = JSON.parse(sent[0].split("\n")[2]);
    expect(event.tags).toEqual({ where: "browser", page: "/join/:id" });
    expect(event.exception.values[0].value).toContain("reading 'days'");
    expect(event.exception.values[0].stacktrace.frames[0]).toMatchObject({
      filename: "assets/GuestRoom-a1.js",
      function: "Room0",
    });
  });

  it("scrubs text and page addresses", () => {
    expect(scrub("mongodb+srv://u:pw@h.net/x failed")).toBe("[link] failed");
    expect(scrub("from 10.1.2.3 token=abc123")).toBe("from [ip] token [hidden]");
    expect(scrub("call +91 98765 43210 now")).toBe("call [number] now");
    expect(scrub("user guest_8-mYgP9Sf1 gone")).toBe("user [id] gone");
    expect(scrub(`Unexpected token 'H', "Hello, my trip"... is not valid JSON`)).not.toContain(
      "trip",
    );
    expect(pagePattern("/share/TESTPARIS1")).toBe("/share/:id");
    expect(pagePattern("/join/abcdefghijkl")).toBe("/join/:id");
    expect(pagePattern("/app/journal/66f0?x=1")).toBe("/app/journal/:id");
    expect(pagePattern("/app/trips")).toBe("/app/trips");
  });
});
