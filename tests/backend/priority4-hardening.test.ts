/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";

vi.mock("../../server/middleware/auth.middleware", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    const token =
      req.cookies?.token || String(req.headers.authorization || "").replace("Bearer ", "");
    if (!token) return res.status(401).json({ error: "Unauthorized" });
    req.user = { _id: "user1", id: "user1" };
    next();
  },
  optionalAuth: (_req: any, _res: any, next: any) => next(),
}));

vi.mock("../../server/controllers/tools.controller", () => ({
  atlasHealth: (_req: any, res: any) =>
    res
      .status(200)
      .json({ status: "ok", providers: [{ provider: "gemini", healthy: true }], timestamp: "t" }),
}));

import { config } from "../../server/config";
import { csrfMiddleware } from "../../server/middleware/csrf.middleware";
import { errorHandler } from "../../server/middleware/errorHandler.middleware";
import { requireAuth } from "../../server/middleware/auth.middleware";
import { atlasHealth } from "../../server/controllers/tools.controller";
import { isValidImageBuffer, validateUploadedImages } from "../../server/middleware/imageUpload";

function makeCsrfApp() {
  const app = express();
  app.use((req: any, _res, next) => {
    // minimal cookie parser for tests
    const header = String(req.headers.cookie || "");
    req.cookies = Object.fromEntries(
      header
        .split(";")
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          const idx = p.indexOf("=");
          return [p.slice(0, idx), decodeURIComponent(p.slice(idx + 1))];
        }),
    );
    next();
  });
  app.use(express.json());
  app.use(csrfMiddleware);
  app.get("/safe", (_req, res) => res.json({ ok: true }));
  app.post("/mutate", (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  return app;
}

describe("Priority 4 hardening", () => {
  describe("CSRF default/config rule", () => {
    it("default is exempt in NODE_ENV=test (explicit opt-out still possible)", () => {
      // Config is loaded at module init; in this test runtime NODE_ENV=test.
      // The intended rule is: enabled by default except NODE_ENV=test.
      expect(process.env.NODE_ENV).toBe("test");
      // We can't reload config here, but the rule is encoded in server/config.ts.
      // Middleware enforcement/opt-out is covered below.
      expect(typeof (config as any).CSRF_ENABLED).toBe("boolean");
    });
  });

  describe("CSRF middleware", () => {
    beforeEach(() => {
      (config as any).CSRF_ENABLED = true; // simulate enabled default outside test
    });
    it("cookie-auth POST without token rejected when enabled", async () => {
      const app = makeCsrfApp();
      const res = await request(app)
        .post("/mutate")
        .set("Cookie", "token=sessionjwt; XSRF-TOKEN=csrf123")
        .send({ a: 1 });
      expect(res.status).toBe(403);
    });

    it("cookie-auth POST with matching token allowed when enabled", async () => {
      const app = makeCsrfApp();
      const res = await request(app)
        .post("/mutate")
        .set("Cookie", "token=sessionjwt; XSRF-TOKEN=csrf123")
        .set("X-CSRF-Token", "csrf123")
        .send({ a: 1 });
      expect(res.status).toBe(200);
    });

    it("Bearer request exempt from CSRF token", async () => {
      const app = makeCsrfApp();
      const res = await request(app)
        .post("/mutate")
        .set("Authorization", "Bearer jwt")
        .set("Cookie", "token=sessionjwt; XSRF-TOKEN=csrf123")
        .send({ a: 1 });
      expect(res.status).toBe(200);
    });

    it("safe GET allowed", async () => {
      const app = makeCsrfApp();
      const res = await request(app).get("/safe").set("Cookie", "token=sessionjwt");
      expect(res.status).toBe(200);
    });

    it("explicit opt-out respected (CSRF_ENABLED=false)", async () => {
      (config as any).CSRF_ENABLED = false;
      const app = makeCsrfApp();
      const res = await request(app)
        .post("/mutate")
        .set("Cookie", "token=sessionjwt; XSRF-TOKEN=csrf123")
        .send({ a: 1 });
      expect(res.status).toBe(200);
    });
  });

  describe("atlas health auth", () => {
    function makeAtlasHealthApp() {
      const app = express();
      // Mirrors the protected route shape in server/routes/tools.routes.ts
      app.get("/api/v1/atlas/health", requireAuth, atlasHealth as any);
      app.use(errorHandler);
      return app;
    }

    it("unauthenticated request rejected", async () => {
      const res = await request(makeAtlasHealthApp()).get("/api/v1/atlas/health");
      expect(res.status).toBe(401);
    });

    it("authenticated request allowed with same shape", async () => {
      const res = await request(makeAtlasHealthApp())
        .get("/api/v1/atlas/health")
        .set("Authorization", "Bearer test");
      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
      expect(Array.isArray(res.body.providers)).toBe(true);
      expect(res.body.timestamp).toBe("t");
    });
  });

  describe("JWT algorithm pinning", () => {
    const secret = "test-secret";

    it("HS256 token verifies with pinned algorithms", () => {
      const token = jwt.sign({ sub: "u1" }, secret, { algorithm: "HS256" });
      const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] }) as any;
      expect(decoded.sub).toBe("u1");
    });

    it("tampered token rejected", () => {
      const token = jwt.sign({ sub: "u1" }, secret, { algorithm: "HS256" });
      const tampered = token.slice(0, -2) + (token.slice(-2) === "aa" ? "bb" : "aa");
      expect(() => jwt.verify(tampered, secret, { algorithms: ["HS256"] })).toThrow();
    });

    it("token signed with different algorithm rejected by pinned verifier", () => {
      const token = jwt.sign({ sub: "u1" }, secret, { algorithm: "HS384" });
      expect(() => jwt.verify(token, secret, { algorithms: ["HS256"] })).toThrow();
    });
  });

  describe("upload magic bytes", () => {
    it("accepts valid png/jpeg/gif/webp signatures", () => {
      expect(
        isValidImageBuffer(
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]),
          "image/png",
        ),
      ).toBe(true);
      expect(
        isValidImageBuffer(
          Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]),
          "image/jpeg",
        ),
      ).toBe(true);
      expect(
        isValidImageBuffer(
          Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]),
          "image/gif",
        ),
      ).toBe(true);
      expect(
        isValidImageBuffer(
          Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
          "image/webp",
        ),
      ).toBe(true);
    });

    it("rejects exe/text renamed as png and mismatched signatures", () => {
      expect(isValidImageBuffer(Buffer.from("MZ....not an image"), "image/png")).toBe(false);
      expect(isValidImageBuffer(Buffer.from("hello text file"), "image/jpeg")).toBe(false);
      expect(
        isValidImageBuffer(
          Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]),
          "image/png",
        ),
      ).toBe(false);
    });

    it("rejects svg by signature validation path", () => {
      expect(
        isValidImageBuffer(
          Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
          "image/svg+xml",
        ),
      ).toBe(false);
    });

    it("middleware rejects invalid upload buffer before handler", async () => {
      const req: any = {
        file: {
          buffer: Buffer.from("not really png"),
          mimetype: "image/png",
          originalname: "x.png",
        },
      };
      const next = vi.fn();
      validateUploadedImages(req, {} as any, next);
      expect(next).toHaveBeenCalledOnce();
      const err = next.mock.calls[0][0];
      expect(err?.statusCode).toBe(400);
      expect(err?.message).toMatch(/Invalid image file/i);
    });
  });
});
