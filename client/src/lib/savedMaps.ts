import { create } from "zustand";
import { isPlaced, mapDays, type MapDay } from "@/lib/mapStops";
import { apiRequest } from "@/lib/queryClient";
import { useAuthStore } from "@/store/authStore";

/**
 * Maps of the area around a trip's stops, or a place someone looked up, kept on the device by the person who
 * asks for them. OpenFreeMap allows this within these limits, for each download
 * a person starts: https://openfreemap.org/tos/ (read 26 December 2026).
 */
export const LIMITS = { tiles: 3000, bytes: 50 * 1024 * 1024, parallel: 4 };

const HOST = "https://tiles.openfreemap.org";
/** Below this the whole region is a few dots; above 14 the same tiles are drawn larger. */
export const ZOOM = { min: 8, max: 14 };
// Labels are cut to Latin letters below, so these are all the letters they need.
const FONTS = ["Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"];
const LETTERS = ["0-255", "256-511", "7680-7935", "8192-8447"];
const EXTRAS = FONTS.length * LETTERS.length + 4;

export interface SavedStop {
  lat: number;
  lon: number;
  day: number;
  time?: string;
  name: string;
}
export interface SavedMap {
  tripId: string;
  userId: string;
  name: string;
  /** Its own cache, so deleting one map can't touch another. */
  cache: string;
  bytes: number;
  savedAt: number;
  stops: SavedStop[];
  /** The whole plan as it was, for the days, order and list. Older saves lack it. */
  days?: MapDay[];
  /** Around a place from Tools > Maps, not a trip: `tripId` is then areaId(). */
  area?: boolean;
  /** The 50 MB ran out before the edges had their street detail. */
  trimmed?: boolean;
}
/** The same place found twice is one map. */
export const areaId = (p: { lat: number; lon: number }) =>
  `place_${p.lat.toFixed(3)}_${p.lon.toFixed(3)}`;
export type TileId = [z: number, x: number, y: number];

export function savedStops(itinerary: unknown): SavedStop[] {
  return mapDays(itinerary)
    .flatMap((d) => d.stops)
    .filter(isPlaced)
    .map(({ lat, lon, dayIndex, time, name }) => ({ lat, lon, day: dayIndex + 1, time, name }));
}

/** The days on a saved map. An older one only knows its placed stops, in order. */
export const savedDays = (map: SavedMap): MapDay[] =>
  map.days ??
  mapDays(
    Array.from({ length: Math.max(0, ...map.stops.map((s) => s.day)) }, (_, i) => ({
      activities: map.stops
        .filter((s) => s.day === i + 1)
        .map(({ name, ...s }) => ({ ...s, title: name })),
    })),
  );

/** Have the places changed since this map was saved? */
export const stopsMoved = (a: SavedStop[], b: SavedStop[]) => {
  const key = (s: SavedStop[]) =>
    JSON.stringify(s.map((x) => `${x.day} ${x.lat} ${x.lon} ${x.name}`).sort());
  return key(a) !== key(b);
};

const tileAt = (lat: number, lon: number, z: number) => {
  const n = 2 ** z;
  const clamp = (v: number) => Math.min(n - 1, Math.max(0, Math.floor(v)));
  return [
    clamp(((lon + 180) / 360) * n),
    clamp(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n),
  ];
};

/** Every tile within `km` of a stop: the wide view first, then nearest streets first. */
export function tilesAround(stops: Pick<SavedStop, "lat" | "lon">[], km: number): TileId[] {
  const found = new Map<string, { id: TileId; far: number }>();
  for (const { lat, lon } of stops) {
    const up = km / 111;
    const across = up / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
    for (let z = ZOOM.min; z <= ZOOM.max; z++) {
      const [cx, cy] = tileAt(lat, lon, z);
      const [x0, y0] = tileAt(lat + up, lon - across, z);
      const [x1, y1] = tileAt(lat - up, lon + across, z);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const far = Math.max(Math.abs(x - cx), Math.abs(y - cy));
          const seen = found.get(`${z}/${x}/${y}`);
          if (!seen || far < seen.far) found.set(`${z}/${x}/${y}`, { id: [z, x, y], far });
        }
    }
  }
  return [...found.values()].sort((a, b) => a.id[0] - b.id[0] || a.far - b.far).map((t) => t.id);
}

/** As wide as fits in the tile limit, up to 5 km around each stop. */
export function planTiles(stops: Pick<SavedStop, "lat" | "lon">[]): TileId[] {
  let tiles: TileId[] = [];
  for (const km of [5, 3, 2, 1, 0.5]) {
    tiles = tilesAround(stops, km);
    if (tiles.length + EXTRAS <= LIMITS.tiles) return tiles;
  }
  return tiles.slice(0, LIMITS.tiles - EXTRAS);
}

const LATIN = ["coalesce", ["get", "name:latin"], ["get", "name_en"], ["get", "name"]];

/** OpenFreeMap's own style, reading from the saved copy instead of the network. */
export function savedStyle(style: any, attribution: string) {
  return {
    ...style,
    sprite: "saved://map/sprite",
    glyphs: "saved://map/font/{fontstack}/{range}",
    sources: {
      openmaptiles: {
        type: "vector",
        tiles: ["saved://map/tile/{z}/{x}/{y}"],
        minzoom: ZOOM.min,
        maxzoom: ZOOM.max,
        // Past the saved streets, draw the wider view instead of a blank.
        sparse: true,
        attribution,
      },
    },
    layers: style.layers
      .filter((l: any) => !l.source || l.source === "openmaptiles")
      .map((l: any) =>
        JSON.stringify(l.layout?.["text-field"] ?? "").includes("name")
          ? { ...l, layout: { ...l.layout, "text-field": LATIN } }
          : l,
      ),
  };
}

/** Where a piece of a map sits in its cache. Never a real address. */
export const pieceUrl = (piece: string) => `/saved-map/${encodeURIComponent(piece)}`;

const LIST = "tripmate-saved-maps";
const PREFIX = "saved-map-";

function readList(): SavedMap[] {
  try {
    const list = JSON.parse(localStorage.getItem(LIST) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Fetches everything into a new cache; throws, leaving nothing behind, if any of it is missing. */
async function fetchMap(
  stops: SavedStop[],
  cacheName: string,
  signal: AbortSignal,
  onProgress: (done: number, total: number, bytes: number) => void,
) {
  const stop = new AbortController();
  const abort = () => stop.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const get = async (url: string) => {
    for (let tries = 0; ; tries++) {
      try {
        const res = await fetch(url, { signal: stop.signal });
        if (res.ok) return await res.blob();
        if (res.status === 429) throw new Error("busy");
        throw new Error(String(res.status));
      } catch (e: any) {
        // A second try for a dropped request, never for "slow down".
        if (stop.signal.aborted || tries || e?.message === "busy") throw e;
      }
    }
  };
  try {
    const cache = await caches.open(cacheName);
    const json = async (url: string) => JSON.parse(await (await get(url)).text());
    const style = await json(`${HOST}/styles/liberty`);
    const planet = await json(`${HOST}/planet`);
    const template: string = planet.tiles[0];
    const pieces: [piece: string, url: string][] = [
      ["sprite.json", `${style.sprite}@2x.json`],
      ["sprite.png", `${style.sprite}@2x.png`],
      ...FONTS.flatMap((f) =>
        LETTERS.map((range): [string, string] => [
          `font/${f}/${range}`,
          `${HOST}/fonts/${encodeURIComponent(f)}/${range}.pbf`,
        ]),
      ),
      ...planTiles(stops).map(([z, x, y]): [string, string] => [
        `tile/${z}/${x}/${y}`,
        template.replace("{z}", `${z}`).replace("{x}", `${x}`).replace("{y}", `${y}`),
      ]),
    ];
    const saved = JSON.stringify(savedStyle(style, planet.attribution));
    await cache.put(pieceUrl("style"), new Response(saved));
    let bytes = saved.length;
    let done = 0;
    let next = 0;
    let trimmed = false;
    onProgress(0, pieces.length, bytes);
    const worker = async () => {
      while (next < pieces.length && !trimmed) {
        const [piece, url] = pieces[next++];
        const blob = await get(url);
        // Pieces run from the wide view to the furthest streets, so what's
        // dropped at the limit is always the edge.
        if (trimmed || bytes + blob.size > LIMITS.bytes) {
          trimmed = true;
          return;
        }
        bytes += blob.size;
        await cache.put(pieceUrl(piece), new Response(blob));
        onProgress(++done, pieces.length, bytes);
      }
    };
    await Promise.all(Array.from({ length: LIMITS.parallel }, worker));
    signal.throwIfAborted();
    return { bytes, trimmed };
  } catch (e) {
    stop.abort();
    await caches.delete(cacheName);
    throw e;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

interface SavedMapsStore {
  maps: SavedMap[];
  /** One at a time, so the limit on parallel requests holds. */
  busy: { tripId: string; done: number; total: number; bytes: number } | null;
  /** Resolves to true once saved, false if cancelled; rejects if it failed. */
  download: (what: {
    id: string;
    name: string;
    stops: SavedStop[];
    days?: MapDay[];
    area?: boolean;
  }) => Promise<boolean>;
  /** New times or order for the same places: nothing to download. */
  retime: (tripId: string, days: MapDay[]) => void;
  cancel: () => void;
  remove: (tripId: string) => Promise<void>;
}

let running: AbortController | null = null;

/** Lives outside any screen, so a download carries on while you look around the app. */
export const useSavedMaps = create<SavedMapsStore>((set, get) => {
  const write = (maps: SavedMap[]) => {
    localStorage.setItem(LIST, JSON.stringify(maps));
    set({ maps });
  };
  return {
    maps: readList(),
    busy: null,
    download: async ({ id, name, stops, days, area }) => {
      const userId = useAuthStore.getState().user?.id;
      if (running || !userId || !stops.length) return false;
      if (!("caches" in window)) throw new Error("This browser can't keep maps.");
      if (!navigator.onLine) throw new Error("You're offline. Downloading needs a connection.");
      const control = (running = new AbortController());
      const cache = `${PREFIX}${id}-${Date.now()}`;
      set({ busy: { tripId: id, done: 0, total: 0, bytes: 0 } });
      try {
        // Leftovers of a download that ended with its tab.
        const keep = new Set(readList().map((m) => m.cache));
        for (const key of await caches.keys())
          if (key.startsWith(PREFIX) && !keep.has(key)) await caches.delete(key);
        const got = await fetchMap(stops, cache, control.signal, (done, total, bytes) =>
          set({ busy: { tripId: id, done, total, bytes } }),
        );
        // Asks the browser not to clear it when space runs low. It may say no.
        void navigator.storage?.persist?.().catch(() => {});
        const old = readList().find((m) => m.tripId === id);
        const map = {
          tripId: id,
          userId,
          name,
          cache,
          savedAt: Date.now(),
          stops,
          days,
          area,
          ...got,
        };
        write([map, ...readList().filter((m) => m.tripId !== id)]);
        if (old) await caches.delete(old.cache);
        return true;
      } catch (e: any) {
        await caches.delete(cache);
        if (control.signal.aborted) return false;
        throw new Error(
          e?.name === "QuotaExceededError"
            ? "There isn't enough space on this device."
            : e?.message === "busy"
              ? "The map service is busy. Try again in a few minutes."
              : "The download stopped. Check your connection and try again.",
        );
      } finally {
        running = null;
        set({ busy: null });
      }
    },
    retime: (tripId, days) =>
      write(readList().map((m) => (m.tripId === tripId ? { ...m, days } : m))),
    cancel: () => running?.abort(),
    remove: async (tripId) => {
      const map = get().maps.find((m) => m.tripId === tripId);
      write(readList().filter((m) => m.tripId !== tripId));
      if (map) await caches.delete(map.cache);
    },
  };
});

/** The newest stops if the trip still opens, otherwise the ones already saved. */
export async function refreshMap(map: SavedMap): Promise<boolean> {
  const { download } = useSavedMaps.getState();
  let { name, stops, days } = map;
  if (map.area) return download({ id: map.tripId, name, stops, area: true });
  const res = await apiRequest("GET", `/api/v1/trips/${map.tripId}`).catch(() => null);
  if (res?.ok) {
    const trip = await res.json();
    const now = savedStops(trip.itinerary);
    if (now.length) {
      stops = now;
      days = mapDays(trip.itinerary, trip.startDate);
    }
    name = trip.destination || name;
  }
  return download({ id: map.tripId, name, stops, days });
}

/** Signing out takes the maps too: they show where a trip's stops are. */
export async function forgetSavedMaps() {
  running?.abort();
  const { maps, remove } = useSavedMaps.getState();
  for (const m of maps) await remove(m.tripId).catch(() => {});
}
