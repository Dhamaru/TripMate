/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../../server/services/billedQuota", async () => {
  const actual = await vi.importActual<typeof import("../../server/services/billedQuota")>(
    "../../server/services/billedQuota",
  );
  return { ...actual, takeGoogleQuota: vi.fn().mockResolvedValue(true) };
});

import request from "supertest";
import { app } from "../../server/index";
import { connectDB, closeDB } from "../helpers/db";
import { TripModel } from "@shared/schema";
import * as billedQuota from "../../server/services/billedQuota";
import { config } from "../../server/config";

const jpeg = (body = "img") =>
  new Response(Buffer.from(body), { headers: { "content-type": "image/jpeg" } });

const wikiEmpty = () =>
  new Response(JSON.stringify({ query: { pages: { "-1": { missing: "" } } } }), {
    headers: { "content-type": "application/json" },
  });

function mockFetch(handler: (url: string) => Response | Promise<Response> | null | undefined) {
  const realFetch = globalThis.fetch;
  return vi.spyOn(globalThis, "fetch").mockImplementation((async (u: any, o: any) => {
    const url = String(u);
    const out = await handler(url);
    if (out) return out;
    // avoid real external calls; let local/in-process calls through
    if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) {
      return realFetch(u, o);
    }
    // fallback APIs used by fallbackImageUrl -> return harmless "no image"
    if (url.includes("en.wikipedia.org/w/api.php")) return wikiEmpty();
    if (url.includes("googleapis.com/maps/api/place/textsearch")) {
      return new Response(JSON.stringify({ results: [] }), {
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("not mocked", { status: 500, headers: { "content-type": "text/plain" } });
  }) as any);
}

let primeBump = 0;
async function primeDestinations() {
  // topDestinationsCache is module-level with 5min TTL; advance time so rebuild happens.
  // Use increasing offsets so repeated primes always exceed the previous expiresAt.
  primeBump += 20;
  const spy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + primeBump * 60 * 1000);
  const res = await request(app).get("/api/v1/public/top-destinations");
  spy.mockRestore();
  return res;
}

// Landing images: fetched upstream once, then served from memory.
describe("destination image cache", () => {
  beforeAll(async () => {
    await connectDB();
    (config as any).GOOGLE_API_KEY = (config as any).GOOGLE_API_KEY || "test-google-key";
    const trips = [
      {
        userId: "real-x1",
        destination: "Hampi",
        days: 1,
        groupSize: 1,
        imageUrl: "https://upload.wikimedia.org/hampi.jpg",
      },
      {
        userId: "real-x2",
        destination: "Failtown",
        days: 1,
        groupSize: 1,
        imageUrl: "https://upload.wikimedia.org/failtown.jpg",
      },
      {
        userId: "real-x3",
        destination: "Quotaville",
        days: 1,
        groupSize: 1,
        imageUrl: "/api/v1/places/photo?ref=abc123&w=400",
      },
      {
        userId: "real-x4",
        destination: "Softmiss",
        days: 1,
        groupSize: 1,
        imageUrl: "https://upload.wikimedia.org/softmiss.jpg",
      },
      {
        userId: "real-x5",
        destination: "Definitemiss",
        days: 1,
        groupSize: 1,
        imageUrl: "https://upload.wikimedia.org/definitemiss.jpg",
      },
      {
        userId: "real-x6",
        destination: "Recovery",
        days: 1,
        groupSize: 1,
        imageUrl: "https://upload.wikimedia.org/recovery.jpg",
      },
      {
        userId: "real-x7",
        destination: "Casecity",
        days: 1,
        groupSize: 1,
        imageUrl: "https://upload.wikimedia.org/casecity.jpg",
      },
    ];
    // The list needs trips from two accounts.
    await TripModel.create([...trips, ...trips.map((t) => ({ ...t, userId: `${t.userId}-b` }))]);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDB();
  });
  beforeEach(() => {
    vi.mocked(billedQuota.takeGoogleQuota).mockResolvedValue(true);
  });

  it("fetches upstream once for repeated requests", async () => {
    await primeDestinations();
    const upstream = vi.fn(async () => jpeg("hampi"));
    mockFetch((url) => (url.includes("upload.wikimedia.org/hampi.jpg") ? upstream() : null));

    for (let i = 0; i < 3; i++) {
      const res = await request(app).get("/api/v1/public/destination-image?d=Hampi");
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("image/jpeg");
    }
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("negative-caches upstream failure: second request returns 404 without refetch", async () => {
    await primeDestinations();
    const upstream = vi.fn(async () => {
      throw new Error("upstream down");
    });
    mockFetch((url) => (url.includes("upload.wikimedia.org/failtown.jpg") ? upstream() : null));

    const first = await request(app).get("/api/v1/public/destination-image?d=Failtown");
    expect(first.status).toBe(400); // fresh failure (BadRequestError)
    expect(upstream).toHaveBeenCalledTimes(1);

    const second = await request(app).get("/api/v1/public/destination-image?d=Failtown");
    expect(second.status).toBe(404);
    expect(second.body.error).toBe("Image temporarily unavailable");
    expect(upstream).toHaveBeenCalledTimes(1); // no refetch
  });

  it("returns 429 on quota denial and does not negative-cache (retry succeeds)", async () => {
    await primeDestinations();
    const upstream = vi.fn(async () => jpeg("quota-ok"));
    mockFetch((url) =>
      url.includes("maps.googleapis.com/maps/api/place/photo") ? upstream() : null,
    );

    vi.mocked(billedQuota.takeGoogleQuota).mockResolvedValueOnce(false);
    const denied = await request(app).get("/api/v1/public/destination-image?d=Quotaville");
    expect(denied.status).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(0); // quota denied before fetch

    // quota restored - next request must try upstream (not negative-cached)
    vi.mocked(billedQuota.takeGoogleQuota).mockResolvedValue(true);
    const retry = await request(app).get("/api/v1/public/destination-image?d=Quotaville");
    expect(retry.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("definite miss gets longer negative-cache than soft miss (Date.now injected)", async () => {
    await primeDestinations();
    const softUpstream = vi.fn(
      async () => new Response("err", { status: 500, headers: { "content-type": "text/plain" } }),
    );
    const defUpstream = vi.fn(
      async () => new Response("gone", { status: 404, headers: { "content-type": "text/plain" } }),
    );
    mockFetch((url) => {
      if (url.includes("upload.wikimedia.org/softmiss.jpg")) return softUpstream();
      if (url.includes("upload.wikimedia.org/definitemiss.jpg")) return defUpstream();
      return null;
    });

    const soft1 = await request(app).get("/api/v1/public/destination-image?d=Softmiss");
    expect(soft1.status).toBe(400);
    const def1 = await request(app).get("/api/v1/public/destination-image?d=Definitemiss");
    expect(def1.status).toBe(400); // fresh definite miss

    // advance 6 minutes: past soft TTL (5m) but within definite TTL (30m)
    const base = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(base + 6 * 60 * 1000);
    try {
      const soft2 = await request(app).get("/api/v1/public/destination-image?d=Softmiss");
      // soft cache expired -> middleware falls through, handler refetches (and fails again)
      expect(soft2.status).toBe(400);
      expect(softUpstream.mock.calls.length).toBeGreaterThan(1);

      const def2 = await request(app).get("/api/v1/public/destination-image?d=Definitemiss");
      // definite still cached -> 404 from middleware, no refetch
      expect(def2.status).toBe(404);
      expect(def2.body.error).toBe("Image temporarily unavailable");
      expect(defUpstream).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("recovers after soft TTL and clears failure on success", async () => {
    await primeDestinations();
    let fail = true;
    const upstream = vi.fn(async () => {
      if (fail) throw new Error("temporary");
      return jpeg("recovered");
    });
    mockFetch((url) => (url.includes("upload.wikimedia.org/recovery.jpg") ? upstream() : null));

    const first = await request(app).get("/api/v1/public/destination-image?d=Recovery");
    expect(first.status).toBe(400);

    // advance past soft TTL
    const base = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(base + 6 * 60 * 1000);
    fail = false;
    try {
      const recovered = await request(app).get("/api/v1/public/destination-image?d=Recovery");
      expect(recovered.status).toBe(200);

      // success cleared failure; normal cache serves it (no extra upstream call beyond the recovery fetch)
      const callsAfterRecovery = upstream.mock.calls.length;
      const cached = await request(app).get("/api/v1/public/destination-image?d=Recovery");
      expect(cached.status).toBe(200);
      expect(upstream.mock.calls.length).toBe(callsAfterRecovery);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("returns 404 for unknown destination and does not negative-cache it", async () => {
    await primeDestinations();
    const upstream = vi.fn(async () => jpeg("ok"));
    mockFetch((url) => (url.includes("upload.wikimedia.org/nosuchplace.jpg") ? upstream() : null));

    const unknown = await request(app).get("/api/v1/public/destination-image?d=NoSuchPlace");
    expect(unknown.status).toBe(404);
    // not the negative-cache 404 shape
    expect(unknown.body.error).not.toBe("Image temporarily unavailable");

    // make it known later; should fetch upstream (not negative-cached)
    const later = {
      destination: "NoSuchPlace",
      days: 1,
      groupSize: 1,
      imageUrl: "https://upload.wikimedia.org/nosuchplace.jpg",
    };
    await TripModel.create([
      { ...later, userId: "real-x8" },
      { ...later, userId: "real-x9" },
    ]);
    await primeDestinations();
    const nowKnown = await request(app).get("/api/v1/public/destination-image?d=NoSuchPlace");
    expect(nowKnown.status).toBe(200);
    expect(upstream).toHaveBeenCalled();
  });

  it("case/whitespace variants share the same cache key", async () => {
    await primeDestinations();
    const upstream = vi.fn(async () => jpeg("case"));
    mockFetch((url) => (url.includes("upload.wikimedia.org/casecity.jpg") ? upstream() : null));

    const a = await request(app).get("/api/v1/public/destination-image?d=Casecity");
    expect(a.status).toBe(200);
    const b = await request(app).get("/api/v1/public/destination-image?d=%20CASECITY%20");
    expect(b.status).toBe(200);
    const c = await request(app).get("/api/v1/public/destination-image?d=casecity");
    expect(c.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
