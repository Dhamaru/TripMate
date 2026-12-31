/// <reference lib="webworker" />
// Hand-written service worker (vite-plugin-pwa's "injectManifest" strategy)
// — replaced the auto-generated one (generateSW) because that mode has no
// hook for custom event listeners, and real push notifications need a
// `push` handler here. Everything generateSW used to build automatically
// (precaching, the 3 runtime-caching rules, the SPA navigation fallback)
// is reproduced below by hand so behavior doesn't change; only the push/
// notificationclick listeners are new. Excluded from the main tsconfig
// (no `webworker` lib there) — vite-plugin-pwa builds this file directly,
// so `vite build` is what actually validates it.
export {};
declare const self: ServiceWorkerGlobalScope;

import { clientsClaim } from "workbox-core";
import {
  cleanupOutdatedCaches,
  precacheAndRoute,
  createHandlerBoundToURL,
} from "workbox-precaching";
import { registerRoute, NavigationRoute } from "workbox-routing";
import { CacheFirst, NetworkFirst } from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { OFFLINE_CACHE, keptOffline } from "./lib/keptOffline";

// A new version waits until no open window would lose anything (lib/appUpdate.ts).
// With every window closed, the browser switches by itself.
self.addEventListener("message", (event) => {
  if (event.data !== "switch") return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const answers = await Promise.all(
        windows.map(
          (w) =>
            new Promise<boolean>((done) => {
              const line = new MessageChannel();
              line.port1.onmessage = (e) => done(e.data !== false);
              // Frozen in the background. It checks again for itself before it reloads.
              setTimeout(() => done(true), 1000);
              w.postMessage("can-switch", [line.port2]);
            }),
        ),
      );
      if (answers.every(Boolean)) await self.skipWaiting();
      else event.ports[0]?.postMessage("busy");
    })(),
  );
});
clientsClaim();
// Old copies of the app's own files only. Saved maps and tiles have other names.
cleanupOutdatedCaches();

// Precache manifest injection point — vite-plugin-pwa replaces this array
// at build time with every built asset's URL + revision hash.
precacheAndRoute(self.__WB_MANIFEST);

// Same denylist the old generateSW config used (vite.config.ts's history):
// /api never serves the app shell, /download is its own static page, not
// a SPA route.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    // /download without a trailing slash showed the SPA's 404 to returning visitors.
    denylist: [/^\/api\//, /^\/download(\/|$)/],
  }),
);

registerRoute(
  ({ url }) => url.origin === self.location.origin && keptOffline(url.pathname),
  new NetworkFirst({
    cacheName: OFFLINE_CACHE,
    // On a weak connection, show the saved copy after 15s instead of the full
    // network timeout. (5s served stale copies of slow-but-working requests.)
    networkTimeoutSeconds: 15,
    plugins: [
      new ExpirationPlugin({ maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 7 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  }),
);

// Map tiles — cacheName MUST match TILE_CACHE_NAME in
// client/src/lib/offlineTiles.ts (the explicit "Download for offline"
// flow writes into this exact cache). OpenTopoMap is the current tile
// provider (see offlineTiles.ts); old OSM/MapTiler/CARTO hostnames kept
// here too so tiles cached under previous providers still serve from
// cache instead of silently falling through to network.
const tileBrowsingCache = new CacheFirst({
  cacheName: "map-tiles-cache",
  plugins: [
    new ExpirationPlugin({ maxEntries: 6000, maxAgeSeconds: 60 * 60 * 24 * 60 }),
    new CacheableResponsePlugin({ statuses: [200] }),
  ],
});
registerRoute(
  ({ url }) =>
    url.hostname.endsWith("tile.opentopomap.org") ||
    url.hostname.endsWith("basemaps.cartocdn.com") ||
    url.hostname === "api.maptiler.com" ||
    url.hostname === "tile.openstreetmap.org",
  async (options) =>
    // Tiles the traveler downloaded for offline use (never expire), then the
    // browsing cache. Name must match TILE_CACHE_NAME in lib/offlineTiles.ts.
    (await caches.match(options.request, { cacheName: "map-tiles-offline" })) ??
    tileBrowsingCache.handle(options),
);

// ── Web push ─────────────────────────────────────────────────────────
/** Asks an open window something. Undefined if it doesn't answer: frozen, or a page without the app. */
const ask = (window: Client, question: unknown): Promise<unknown> =>
  new Promise((done) => {
    const line = new MessageChannel();
    line.port1.onmessage = (e) => done(e.data);
    setTimeout(() => done(undefined), 700);
    window.postMessage(question, [line.port2]);
  });
const openWindows = () =>
  self.clients.matchAll({ type: "window", includeUncontrolled: true }) as Promise<WindowClient[]>;
// Safari takes the permission away from an app that gets a push and shows nothing.
const mustShow = !/Chrom|Firefox/.test(self.navigator.userAgent);

// Payload shape is set by server/push.ts: { title, body, url?, test? }.
self.addEventListener("push", (event: PushEvent) => {
  let data: { title?: string; body?: string; url?: string; test?: boolean } = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { title: "TripMate", body: event.data?.text() || "" };
  }
  event.waitUntil(
    (async () => {
      if (!data.test && !mustShow) {
        // The bell on screen has already said it.
        const seen = (await openWindows()).filter((w) => w.visibilityState === "visible");
        if ((await Promise.all(seen.map((w) => ask(w, "bell-on-screen")))).includes(true)) return;
      }
      await self.registration.showNotification(data.title || "TripMate", {
        body: data.body || "",
        icon: "/pwa-192x192.png",
        badge: "/pwa-192x192.png",
        data: { url: data.url },
      });
    })(),
  );
});

// A tap goes to the open app, which moves there by itself and can ask about
// unsaved work first. A window that doesn't answer is reloaded there, and with
// none open a new one is.
self.addEventListener("notificationclick", (event: NotificationEvent) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string })?.url;
  event.waitUntil(
    (async () => {
      for (const window of await openWindows()) {
        try {
          await window.focus();
          if (!url || (await ask(window, { open: url }))) return;
          if (await window.navigate(url)) return;
        } catch {
          /* that one can't be used: try the next */
        }
      }
      await self.clients.openWindow(url || "/app/home");
    })(),
  );
});
