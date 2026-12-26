import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetSavedMaps,
  LIMITS,
  planTiles,
  savedDays,
  savedStyle,
  stopsMoved,
  tilesAround,
  useSavedMaps,
  type SavedStop,
} from "@/lib/savedMaps";
import { useAuthStore } from "@/store/authStore";

const stop = (lat: number, lon: number, day = 1): SavedStop => ({ lat, lon, day, name: "A stop" });
const GOA = [stop(15.55, 73.75), stop(15.5, 73.91, 2)];

/** Just enough of the browser's Cache Storage. */
let store: Map<string, Map<string, Response>>;
/** What the map service sends for each tile, and how many requests were open at once. */
let tileBytes: number;
let open: number;
let most: number;
let asked: string[];
let failTiles: number;

beforeEach(() => {
  store = new Map();
  tileBytes = 100;
  open = most = failTiles = 0;
  asked = [];
  vi.stubGlobal("caches", {
    open: async (n: string) => {
      if (!store.has(n)) store.set(n, new Map());
      const c = store.get(n)!;
      return { put: async (u: string, r: Response) => void c.set(u, r) };
    },
    keys: async () => [...store.keys()],
    delete: async (n: string) => store.delete(n),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(url);
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 0));
      open--;
      init?.signal?.throwIfAborted();
      const text = (body: unknown) => ({
        ok: true,
        status: 200,
        blob: async () => ({ size: 10, text: async () => JSON.stringify(body) }),
      });
      if (url.endsWith("/styles/liberty")) return text({ sprite: "https://x/sprite", layers: [] });
      if (url.endsWith("/planet"))
        return text({ tiles: ["https://x/{z}/{x}/{y}.pbf"], attribution: "OpenFreeMap" });
      if (failTiles && url.endsWith(".pbf")) return { ok: false, status: failTiles };
      return { ok: true, status: 200, blob: async () => ({ size: tileBytes }) };
    }),
  );
  vi.stubGlobal(
    "Response",
    class {
      constructor(public body: unknown) {}
    },
  );
  localStorage.clear();
  useSavedMaps.setState({ maps: [], busy: null });
  useAuthStore.setState({ user: { id: "u1" } as any });
});
afterEach(() => vi.unstubAllGlobals());

const save = () => useSavedMaps.getState().download({ id: "t1", name: "Goa", stops: GOA });

/** Part way through: told by the store, since a fast machine finishes between two looks. */
const underWay = () =>
  new Promise<void>((resolve) => {
    const stop = useSavedMaps.subscribe(({ busy }) => {
      if ((busy?.done ?? 0) > 3) {
        stop();
        resolve();
      }
    });
  });

describe("which tiles a map needs", () => {
  it("covers every stop, wide view first", () => {
    const tiles = planTiles(GOA);
    const zooms = tiles.map(([z]) => z);
    expect(zooms).toEqual([...zooms].sort((a, b) => a - b));
    expect(new Set(tiles.map(String)).size).toBe(tiles.length);
    // Baga, Goa at zoom 14.
    expect(tiles.map(String)).toContain("14,11548,7474");
  });

  it("stays within the limit however many stops there are", () => {
    const many = Array.from({ length: 80 }, (_, i) => stop(8 + i * 0.3, 73 + (i % 9)));
    expect(tilesAround(many, 5).length).toBeGreaterThan(LIMITS.tiles);
    expect(planTiles(many).length).toBeLessThan(LIMITS.tiles);
  });

  it("survives the poles and the date line", () => {
    for (const s of [stop(89.9, 0), stop(-89.9, 0), stop(-17, 179.99)])
      for (const [z, x, y] of tilesAround([s], 5)) {
        expect(x >= 0 && x < 2 ** z).toBe(true);
        expect(y >= 0 && y < 2 ** z).toBe(true);
      }
  });
});

it("rewrites the style so nothing points at the network", () => {
  const style = savedStyle(
    {
      sprite: "https://x/sprite",
      glyphs: "https://x/{fontstack}",
      sources: { ne2_shaded: { url: "https://x" }, openmaptiles: { url: "https://x" } },
      layers: [
        { id: "bg" },
        { id: "relief", source: "ne2_shaded" },
        { id: "town", source: "openmaptiles", layout: { "text-field": ["get", "name:nonlatin"] } },
      ],
    },
    "OpenFreeMap",
  );
  expect(JSON.stringify(style)).not.toContain("https://");
  // Off the saved streets, the wider view is drawn instead of a blank.
  expect(style.sources.openmaptiles.sparse).toBe(true);
  expect(style.layers.map((l: any) => l.id)).toEqual(["bg", "town"]);
});

it("knows when the stops have changed", () => {
  expect(stopsMoved(GOA, [...GOA].reverse())).toBe(false);
  expect(stopsMoved(GOA, [GOA[0]])).toBe(true);
});

it("still puts days and order on a map saved before it kept them", () => {
  const old = { stops: [stop(15.55, 73.75), stop(15.5, 73.91, 3)] } as any;
  expect(savedDays(old).map((d) => d.stops.map((s) => [s.dayIndex, s.order, s.name]))).toEqual([
    [[0, 1, "A stop"]],
    [],
    [[2, 1, "A stop"]],
  ]);
});

describe("downloading", () => {
  it("saves the map with no more than 4 requests at once", async () => {
    expect(await save()).toBe(true);
    expect(most).toBe(LIMITS.parallel);
    const [map] = useSavedMaps.getState().maps;
    expect(map).toMatchObject({ tripId: "t1", userId: "u1", name: "Goa", trimmed: false });
    expect(asked.length).toBeLessThanOrEqual(LIMITS.tiles);
    expect(JSON.parse(localStorage.getItem("tripmate-saved-maps")!)).toHaveLength(1);
    expect([...store.keys()]).toEqual([map.cache]);
  });

  it("stops at 50 MB and says the edges are missing", async () => {
    tileBytes = 2 * 1024 * 1024;
    expect(await save()).toBe(true);
    const [map] = useSavedMaps.getState().maps;
    expect(map.trimmed).toBe(true);
    expect(map.bytes).toBeLessThanOrEqual(LIMITS.bytes);
  });

  it("leaves nothing behind when cancelled", async () => {
    const going = save();
    await underWay();
    useSavedMaps.getState().cancel();
    expect(await going).toBe(false);
    expect(store.size).toBe(0);
    expect(useSavedMaps.getState()).toMatchObject({ maps: [], busy: null });
  });

  it("keeps the old map when an update fails", async () => {
    await save();
    const [old] = useSavedMaps.getState().maps;
    failTiles = 500;
    await expect(save()).rejects.toThrow("Check your connection");
    expect([...store.keys()]).toEqual([old.cache]);
    expect(useSavedMaps.getState().maps).toEqual([old]);
  });

  it("never asks again when the service says slow down", async () => {
    failTiles = 429;
    await expect(save()).rejects.toThrow("busy");
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("goes when the person signs out, even half way", async () => {
    await save();
    const going = save();
    await underWay();
    await forgetSavedMaps();
    await going;
    expect(store.size).toBe(0);
    expect(localStorage.getItem("tripmate-saved-maps")).toBe("[]");
  });
});
