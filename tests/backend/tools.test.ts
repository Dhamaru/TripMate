/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { config } from "../../server/config";
import request from "supertest";
import { app } from "../../server/index";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { createUser } from "../helpers/factories";

describe("External Tools API (Proxies)", () => {
  let token: string;

  beforeAll(async () => {
    await connectDB();
    const signupRes = await request(app).post("/api/v1/auth/signup").send(createUser());
    token = signupRes.body.token;
  });
  afterAll(async () => await closeDB());

  it("should fetch weather data from Open-Meteo via proxy", async () => {
    // /weather/forecast requires auth; the response is AiUtilitiesService's
    // transformed shape ({current, forecast, recommendations}), not a raw
    // Open-Meteo passthrough.
    const res = await request(app)
      .get("/api/v1/weather/forecast?lat=35.6762&lon=139.6503")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.current).toBeDefined();
    expect(res.body.source).toBe("fallback-route");
    expect(res.body.current.temperature).toBe(26);
    expect(res.body.forecast[1]).toMatchObject({ date: "2025-06-02", high: 30, condition: "Rain" });
  });

  it("should search for places via Nominatim proxy", async () => {
    // /places/search is a billed-capable proxy — requireAuth as of the
    // acceptance-review fix (an unauthenticated IP could otherwise rack up
    // billed Google calls with no account required).
    const res = await request(app)
      .get("/api/v1/places/search?q=Tokyo")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    // This hits real Nominatim (with a Google fallback that needs
    // GOOGLE_API_KEY, not set in CI) — a shared CI runner IP can get
    // rate-limited or transiently return zero results, so only assert
    // content when something actually came back rather than hard-failing
    // on third-party flakiness.
    if (res.body.items.length > 0) {
      expect(res.body.items[0].display_name).toMatch(/Tokyo/i);
    }
  });

  it("should fetch POIs via Overpass proxy", async () => {
    const res = await request(app).get(
      "/api/v1/places/nearby?lat=35.6762&lon=139.6503&type=attraction",
    );

    expect(res.status).toBe(200);
    expect(res.body.elements).toBeDefined();
    expect(res.body.elements.length).toBeGreaterThan(0);
  });

  it("should fetch exchange rates via Frankfurter proxy", async () => {
    // latestCurrency converts a single from->to pair ({rate, convertedAmount,
    // currencyName}), not a multi-symbol {rates:{...}} map.
    const res = await request(app).get("/api/v1/currency/latest?from=USD&to=JPY");

    expect(res.status).toBe(200);
    expect(typeof res.body.rate).toBe("number");
    expect(res.body.currencyName).toBe("JPY");
    expect(res.body.date).toBe("2025-06-01");
  });

  it("asks Frankfurter's wider list for money the European bank leaves out", async () => {
    server.use(
      http.get("https://api.frankfurter.app/latest", () => HttpResponse.json({}, { status: 404 })),
      http.get("https://api.frankfurter.dev/v2/rates", () =>
        HttpResponse.json([{ date: "2026-12-24", base: "AED", quote: "INR", rate: 24.5 }]),
      ),
    );
    const res = await request(app).get("/api/v1/currency/latest?from=AED&to=INR");
    expect(res.body).toMatchObject({ rate: 24.5, date: "2026-12-24" });

    server.use(http.get("https://api.frankfurter.dev/v2/rates", () => HttpResponse.json([])));
    const none = await request(app).get("/api/v1/currency/latest?from=KES&to=INR");
    expect(none.status).toBeGreaterThanOrEqual(500);
  });

  it("resolves an autocomplete place_id to coordinates and rejects junk ids", async () => {
    const bad = await request(app)
      .get("/api/v1/places/location?placeId=../../etc")
      .set("Authorization", `Bearer ${token}`);
    expect(bad.status).toBe(400);

    (config as any).GOOGLE_API_KEY = "test-key";
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({
          result: {
            formatted_address: "RR Peta Rd, Vijayawada",
            geometry: { location: { lat: 16.5379, lng: 80.6365 } },
          },
        }),
      })),
    );
    try {
      const res = await request(app)
        .get("/api/v1/places/location?placeId=ChIJabcdefghijk")
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ lat: 16.5379, lng: 80.6365, address: "RR Peta Rd, Vijayawada" });
    } finally {
      vi.stubGlobal("fetch", realFetch);
    }
  });
});
