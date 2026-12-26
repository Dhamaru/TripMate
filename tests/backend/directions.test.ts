/** @vitest-environment node */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ ORS_API_KEY: "ors-secret" as string | undefined }));
vi.mock("../../server/config", () => ({ config }));
vi.mock("../../server/middleware/auth.middleware", () => ({
  requireAuth: (req: any, res: any, next: any) =>
    req.headers["x-in"] ? ((req.user = { _id: req.headers["x-in"] }), next()) : res.sendStatus(401),
}));
import directions from "../../server/routes/directions.routes";

const app = express().use(express.json()).use("/d", directions);
app.use((err: any, _req: any, res: any, _next: any) => res.sendStatus(err.statusCode ?? 500));
const upstream = vi.fn();
const send = (path: string, body: object, who = "asha") =>
  request(app).post(`/d${path}`).set("x-in", who).send(body);

const place = (name: string, lat: number, lon: number, layer = "venue") => ({
  geometry: { coordinates: [lon, lat] },
  properties: { gid: name, name, label: `${name}, Panaji, India`, layer },
});
const trip = { from: { lat: 15.49, lon: 73.82 }, to: { lat: 15.55, lon: 73.76 } };

beforeEach(() => {
  config.ORS_API_KEY = "ors-secret";
  upstream.mockReset();
  vi.stubGlobal("fetch", upstream);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("live directions", () => {
  it("sends bare coordinates and the key, and hands back the line and turns", async () => {
    upstream.mockResolvedValue(
      Response.json({
        features: [
          {
            geometry: {
              coordinates: [
                [73.82, 15.49],
                [73.76, 15.55],
              ],
            },
            properties: {
              summary: { distance: 9000, duration: 900 },
              segments: [
                { steps: [{ instruction: "Head north", duration: 900, way_points: [0, 1] }] },
              ],
            },
          },
        ],
      }),
    );
    const res = await send("/", trip);
    expect(res.body).toEqual({
      line: [
        [15.49, 73.82],
        [15.55, 73.76],
      ],
      metres: 9000,
      seconds: 900,
      steps: [{ text: "Head north", seconds: 900, at: 0 }],
    });
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe("https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson");
    expect(init.headers.Authorization).toBe("ors-secret");
    expect(JSON.parse(init.body)).toEqual({
      coordinates: [
        [73.82, 15.49],
        [73.76, 15.55],
      ],
    });
  });

  it.each([
    [404, 422],
    [429, 429],
    [403, 503],
    [500, 502],
  ])("when the service says %i, answers %i without the key or the place", async (theirs, ours) => {
    upstream.mockResolvedValue(Response.json({ error: { code: 2010 } }, { status: theirs }));
    const res = await send("/", trip);
    expect(res.status).toBe(ours);
    const said = res.text + JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(said).not.toMatch(/ors-secret|15\.49|73\.82/);
  });

  it("says it isn't set up, and asks nobody, without a key", async () => {
    config.ORS_API_KEY = undefined;
    expect((await send("/", trip)).status).toBe(503);
    expect((await send("/places", { text: "fort" })).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("is for signed-in people, and refuses nonsense", async () => {
    expect((await request(app).post("/d").send(trip)).status).toBe(401);
    expect((await send("/", { from: { lat: 95, lon: 0 }, to: trip.to })).status).toBe(400);
    expect((await send("/places", { text: "ab" })).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("place suggestions", () => {
  it("stays in the country you're in, nearest first, name apart from address", async () => {
    upstream.mockImplementation(async (url: string) =>
      url.includes("/reverse")
        ? Response.json({ features: [{ properties: { country: "India", country_a: "IND" } }] })
        : Response.json({
            features: [
              place("Fort Far", 18.5, 73.9),
              place("Fort Near", 15.5, 73.82),
              place("12 Fort Road", 15.52, 73.82, "address"),
            ],
          }),
    );
    const near = { lat: 15.49123, lon: 73.82456 };
    const res = await send("/places", { text: "fort", near });
    expect(res.body.country).toBe("India");
    expect(res.body.items.map((i: any) => [i.name, i.address, i.rough])).toEqual([
      ["Fort Near", "Panaji, India", false],
      ["12 Fort Road", "Panaji, India", true],
      ["Fort Far", "Panaji, India", false],
    ]);
    const url = new URL(upstream.mock.calls[1][0]);
    expect(url.searchParams.get("boundary.country")).toBe("IND");
    // To within a kilometre, no closer.
    expect(url.searchParams.get("focus.point.lat")).toBe("15.49");

    // The country is remembered, so typing on costs one request, not two.
    await send("/places", { text: "fort a", near });
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it("still finds places with no idea where you are", async () => {
    upstream.mockResolvedValue(Response.json({ features: [place("Fort", 1, 2)] }));
    const res = await send("/places", { text: "fort", near: null });
    expect(res.body.items).toHaveLength(1);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
