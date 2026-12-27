/** @vitest-environment node */
import { createHash } from "crypto";
import express from "express";
import fs from "fs";
import request from "supertest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appVersion, serveStatic } from "../../server/vite";

const PAGE = '<script type="module" crossorigin src="/assets/index-Ab_1-x.js"></script>';
const real = { exists: fs.existsSync, read: fs.readFileSync };

beforeEach(() => {
  vi.spyOn(fs, "existsSync").mockImplementation((p) => /public/.test(String(p)) || real.exists(p));
  vi.spyOn(fs, "readFileSync").mockImplementation(((p: any, o: any) =>
    /public.index\.html$/.test(String(p)) ? PAGE : real.read(p, o)) as never);
});
afterEach(() => vi.restoreAllMocks());

it("goes by the main file's name, as the page does", () => {
  expect(appVersion()).toBe("index-Ab_1-x");
});

it("says a file from another version is missing, instead of answering with the page", async () => {
  const app = express();
  serveStatic(app);
  const res = await request(app).get("/assets/Home-old.js");
  expect(res.status).toBe(404);
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.text).not.toContain("<");
});

it("lets the page's own two scripts run in production", () => {
  const page = real.read("client/index.html", "utf-8") as string;
  const allowed = real.read("server/middleware/security.middleware.ts", "utf-8") as string;
  // Git on Windows may check the file out with CRLF; the live build has LF.
  const scripts = [...page.replace(/\r\n/g, "\n").matchAll(/<script>([\s\S]*?)<\/script>/g)];
  expect(scripts).toHaveLength(2);
  for (const [, code] of scripts)
    expect(allowed).toContain(`'sha256-${createHash("sha256").update(code).digest("base64")}'`);
});
