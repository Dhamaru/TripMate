import { placeKey } from "../utils/placeKey";
import { TEST_EMAIL_RE } from "../utils/testAccounts";
import { Request, Response, NextFunction } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { FUNERAL, HAND_PICKED_NAMES, handPicked } from "@shared/handPicked";
import { CITY_PRICES } from "@shared/cityRates";
import { isListedCity } from "@shared/tripCost";
import { snapWikimediaThumb } from "@shared/wikimediaThumb";
import { placePhoto } from "../services/tripPhoto";
import { config } from "../config";
import { BadRequestError, NotFoundError, TooManyRequestsError } from "../errors";
import mongoose from "mongoose";
import { AiUtilitiesService } from "../AiUtilitiesService";
import { TripModel, UserModel } from "@shared/schema";
import { googleFetch, takeGoogleQuota } from "../services/billedQuota";
import { whenClosed } from "../services/untilCancelled";
import { ANYWHERE_SOS, COUNTRY_SOS } from "@shared/emergencyNumbers";

const startTime = Date.now();

// Was `new AiUtilitiesService()` at every call site in this file (6 of
// them) -- the service's 5-minute response cache and in-flight-request
// dedup are instance fields, so a fresh instance per request means every
// single request starts with an empty cache and immediately gets
// garbage-collected, making the cache permanently dead weight. Every
// request to every tool in this file was hitting the underlying AI/Places
// APIs cold, uncached, every time. Module-level singleton, matching the
// pattern agent.controller.ts already uses correctly.
const aiUtils = new AiUtilitiesService();

// A throwaway QA account (@example.com, matches the golden-eval/manual-test
// pattern), the persistent Claude Code agent test account (@tripmate.dev,
// deliberately kept rather than deleted after each verification pass), or
// a guest session must never inflate public-facing numbers — same rule
// already enforced everywhere else real-vs-test accounts are counted in
// this codebase.
const QA_EMAIL_RE = TEST_EMAIL_RE;

let publicStatsCache: { data: any; expiresAt: number } | null = null;
const PUBLIC_STATS_TTL_MS = 5 * 60 * 1000;

export const getPublicStats = asyncHandler(
  async (_req: Request, res: Response, next: NextFunction) => {
    if (publicStatsCache && publicStatsCache.expiresAt > Date.now()) {
      return res.status(200).json(publicStatsCache.data);
    }

    const excludedUserIds = await UserModel.find({
      $or: [{ isGuest: true }, { email: QA_EMAIL_RE }],
    }).distinct("_id");

    const [tripsPlanned, destinations, travelers] = await Promise.all([
      TripModel.countDocuments({ userId: { $nin: excludedUserIds }, isDraft: { $ne: true } }),
      TripModel.distinct("destination", { userId: { $nin: excludedUserIds } }),
      UserModel.countDocuments({ isGuest: { $ne: true }, email: { $not: QA_EMAIL_RE } }),
    ]);

    // Distinct destination strings can differ only by case/whitespace
    // ("Paris" vs "paris "), which would double-count the same place.
    const destinationsPlanned = new Set(destinations.map((d: string) => d.trim().toLowerCase()))
      .size;

    const data = {
      tripsPlanned,
      destinationsPlanned,
      travelers,
      generatedAt: new Date().toISOString(),
    };
    publicStatsCache = { data, expiresAt: Date.now() + PUBLIC_STATS_TTL_MS };
    res.status(200).json(data);
  },
);

let topDestinationsCache: { data: any; expiresAt: number } | null = null;

// Populated on every getTopDestinations build so getDestinationImage can
// resolve a destination name to its real upstream image URL server-side —
// the client only ever sees "/public/destination-image?d=Paris", never the
// underlying Google Places URL, which carries our live GOOGLE_API_KEY in
// its query string. Returning that URL directly to a public, unauthenticated
// landing page would publish the key to anyone who opens devtools.
const destinationImageUrls = new Map<string, string>();

// Leftover scratch/QA data (e.g. a manually-created "Spoof Test City" trip
// from an otherwise-real, non-@example.com account) isn't caught by the
// guest/QA-email filter above but has no business on a public showcase —
// same hygiene rule as excluding QA accounts from real-user stats.
const JUNK_DESTINATION_RE = /\b(test|spoof|sample|dummy|lorem|asdf|qwerty)\b/i;

// Only images our own pipeline produced (Places via our proxy, Wikimedia);
// a trip's imageUrl is user-editable and must not reach the public page.
// Hand-picked places need no stored photo.
const HAND_PICKED_RE = new RegExp(`(^|\\P{L})(${HAND_PICKED_NAMES.join("|")})(?!\\p{L})`, "iu");
const OWN_IMAGE_RE = /^(\/api\/v1\/places\/photo\?|https:\/\/(upload|thumb)\.wikimedia\.org\/)/;
// Destinations whose image failed to load; left off the showcase until the
// next restart rather than showing a broken tile to every visitor.
const brokenDestinationImages = new Set<string>();

// "MANALI" -> "Manali"; mixed-case names are left as the traveler typed them.
// ("dwaraka" -> "Dwaraka" too: all-lowercase is as untidy as all-caps.)
const displayName = (name: string) =>
  name === name.toUpperCase() || name === name.toLowerCase()
    ? name.toLowerCase().replace(/(^|[\s\-(])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase())
    : name;

// Spelling variants of one place ("vishakapatnam" / "visakhapatnam").
function nearlySame(a: string, b: string) {
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 2) return false;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length] <= 2;
}

// Shared by both handlers below: getTopDestinations serves it as the list
// response, getDestinationImage relies on it (rebuilding if stale/cold) to
// resolve a destination name back to its real upstream URL.
async function buildTopDestinations() {
  // Cache validity must not depend on how many destinations were found: a
  // fresh deploy (or a run where every stored image was broken) produces an
  // empty list, and requiring a non-empty map meant the two public,
  // unauthenticated endpoints re-ran a User scan + trips aggregation on
  // EVERY request instead of once per TTL.
  if (topDestinationsCache && topDestinationsCache.expiresAt > Date.now()) {
    return topDestinationsCache.data;
  }

  const excludedUserIds = await UserModel.find({
    $or: [{ isGuest: true }, { email: QA_EMAIL_RE }],
  }).distinct("_id");

  const raw = await TripModel.aggregate([
    {
      $match: {
        userId: { $nin: excludedUserIds },
        isDraft: { $ne: true },
        $or: [{ imageUrl: { $regex: OWN_IMAGE_RE } }, { destination: HAND_PICKED_RE }],
      },
    },
    {
      $group: {
        // "Goa" and "Goa, India" are one place: group on the part before the comma.
        _id: {
          $trim: {
            input: { $arrayElemAt: [{ $split: [{ $toLower: "$destination" }, ","] }, 0] },
          },
        },
        destination: { $first: "$destination" },
        imageUrl: { $first: "$imageUrl" },
        tripCount: { $sum: 1 },
        users: { $addToSet: "$userId" },
      },
    },
    { $sort: { tripCount: -1 } },
    { $limit: 40 }, // buffer above the filters below, then trimmed to 10
    {
      $project: {
        _id: 1,
        destination: 1,
        imageUrl: 1,
        tripCount: 1,
        users: 1,
      },
    },
  ]);

  // Merge spelling variants into the more-travelled entry.
  const merged: typeof raw = [];
  for (const r of raw) {
    const same = merged.find((m) => nearlySame(m._id, r._id));
    if (same) {
      same.tripCount += r.tripCount;
      same.users = [...new Set([...same.users, ...r.users].map(String))];
    } else merged.push({ ...r });
  }
  const usable = merged.filter(
    (r) =>
      !JUNK_DESTINATION_RE.test(r.destination) &&
      !brokenDestinationImages.has(r.destination.trim().toLowerCase()),
  );
  // A place on the public page needs trips from two different accounts, so
  // one account can't put its own text, or its own plans, there.
  const shown = usable.filter((r) => r.users.length >= 2);

  destinationImageUrls.clear();
  // A place in India leads, places abroad come next to it, then the rest of India.
  const inIndia = (r: { _id: string; destination: string }) =>
    !!handPicked(r.destination) ||
    isListedCity(r.destination) ||
    Object.keys(CITY_PRICES).some((city) => nearlySame(city, r._id));
  const home = shown.filter(inIndia);
  const abroad = shown.filter((r) => !inIndia(r));
  const results = [...home.slice(0, 1), ...abroad, ...home.slice(1)].slice(0, 10).map((r) => {
    if (r.imageUrl && !FUNERAL.test(r.imageUrl))
      destinationImageUrls.set(r.destination.trim().toLowerCase(), r.imageUrl);
    return {
      destination: displayName(r.destination),
      tripCount: r.tripCount,
      imageUrl: `/api/v1/public/destination-image?d=${encodeURIComponent(r.destination)}`,
    };
  });

  const data = { destinations: results, generatedAt: new Date().toISOString() };
  topDestinationsCache = { data, expiresAt: Date.now() + PUBLIC_STATS_TTL_MS };
  return data;
}

export const getTopDestinations = asyncHandler(
  async (_req: Request, res: Response, next: NextFunction) => {
    res.status(200).json(await buildTopDestinations());
  },
);

const DESTINATION_IMAGE_ALLOWED_HOSTS = new Set(["maps.googleapis.com", "upload.wikimedia.org"]);
// Wikipedia's pageimages API answers with thumb.wikimedia.org (a separate CDN
// host from upload.wikimedia.org) for the thumbnail size we request — live-
// reported as "Host not allowed" 400s on the landing page for any destination
// whose representative trip's imageUrl came from that endpoint. Any
// *.wikimedia.org host is Wikimedia's own CDN, so allow the whole domain
// instead of chasing individual subdomains as they add more.
function isAllowedImageHost(hostname: string): boolean {
  return DESTINATION_IMAGE_ALLOWED_HOSTS.has(hostname) || hostname.endsWith(".wikimedia.org");
}

async function fallbackImageUrl(destination: string): Promise<string | null> {
  // "Tokyo & Kyoto" → "Tokyo": first named place is what has a page.
  const title = destination.split(/[,&/]| and /i)[0].trim();
  if (!title) return null;
  const j = await fetch(
    `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageimages&format=json&pithumbsize=960&redirects=1`,
    {
      headers: { "User-Agent": config.USER_AGENT },
      signal: AbortSignal.timeout(8_000),
    },
  )
    .then((r) => r.json())
    .catch(() => null);
  const page: any = j?.query?.pages && Object.values(j.query.pages)[0];
  if (page?.thumbnail?.source && !FUNERAL.test(page.thumbnail.source)) return page.thumbnail.source;
  // Disambiguation pages ("Manali", "Ise") have no image — ask Places.
  if (!config.GOOGLE_API_KEY) return null;
  const g = await googleFetch(
    `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(title)}&key=${config.GOOGLE_API_KEY}`,
  )
    .then((r) => (r ? r.json() : null))
    .catch(() => null);
  // Places only — a bare "ise" otherwise matched a Bengaluru classroom.
  const PLACE_TYPES = ["political", "natural_feature", "tourist_attraction", "colloquial_area"];
  const ref = g?.results?.find(
    (r: any) => r.photos?.[0] && r.types?.some((t: string) => PLACE_TYPES.includes(t)),
  )?.photos[0].photo_reference;
  return ref
    ? `https://maps.googleapis.com/maps/api/place/photo?maxwidth=960&photo_reference=${encodeURIComponent(ref)}&key=${config.GOOGLE_API_KEY}`
    : null;
}

// The landing page shows the same ~10 images to every visitor. Keeping the
// bytes here means a reload doesn't re-download them (Google Photos is billed)
// or count against the per-visitor image limit (see the route).
const DEST_IMAGE_TTL_MS = 24 * 60 * 60 * 1000;
const DEST_IMAGE_FAIL_TTL_MS = 5 * 60 * 1000; // negative-cache: don't hammer upstream/rate-limit on repeated misses
const destinationImageBytes = new Map<string, { body: Buffer; type: string; at: number }>();
const destinationImageFailures = new Map<string, number>(); // key -> retry-after timestamp

// Keeps the negative cache bounded even though keys are server-derived
// destination names (they can only be added after a successful lookup).
function rememberImageFailure(key: string, ttlMs: number) {
  if (destinationImageFailures.size >= 200) {
    const now = Date.now();
    for (const [k, until] of destinationImageFailures) {
      if (until <= now) destinationImageFailures.delete(k);
    }
  }
  destinationImageFailures.set(key, Date.now() + ttlMs);
}

export function serveCachedDestinationImage(req: Request, res: Response, next: NextFunction) {
  const key = String(req.query.d || "")
    .trim()
    .toLowerCase();
  const hit = destinationImageBytes.get(key);
  if (hit && Date.now() - hit.at <= DEST_IMAGE_TTL_MS) {
    res.setHeader("Content-Type", hit.type);
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(hit.body);
  }
  const failedUntil = destinationImageFailures.get(key);
  if (failedUntil && failedUntil > Date.now()) {
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.status(404).json({ error: "Image temporarily unavailable" });
  }
  if (failedUntil) destinationImageFailures.delete(key);
  return next();
}

export const getDestinationImage = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const destination = String(req.query.d || "")
      .trim()
      .toLowerCase();
    if (!destination) throw new BadRequestError("d is required");

    // Falls through here only if the in-memory cache was cleared (cold
    // start, or the 5-minute TTL rolled over) since the client's list
    // was rendered — refresh it before answering rather than 404ing.
    if (destinationImageUrls.size === 0) {
      await buildTopDestinations();
    }

    const rawUrl = destinationImageUrls.get(destination);
    // A card can outlive the 5-minute list it came from; that's "gone", not a bad request.
    if (!rawUrl) throw new NotFoundError("Unknown destination");

    // Live-reported: GET .../destination-image?d=VISHAKAPATNAM 500'd on
    // every request, breaking that image slot on the landing page for
    // every visitor. Root cause: some real trip's stored imageUrl isn't
    // a valid absolute URL (the aggregate above only guards against
    // null/empty, not malformed), so `new URL()` throws a native
    // TypeError - not an AppError, so the global error handler had no
    // statusCode to read and defaulted to 500 instead of a clean 400.
    //
    // Acceptance-review follow-up (2026-09-11): that turned the 500 into a
    // clean 400, but never made the image load — a Google-Places-sourced
    // trip stores imageUrl as OUR OWN relative proxy path
    // (`/api/v1/places/photo?ref=...`, see trips.controller.ts /
    // places.routes.ts:148 — the point of that is keeping GOOGLE_API_KEY out
    // of client-visible URLs), which is a perfectly valid stored value but
    // isn't parseable as an absolute URL at all. That was 4 of 8 landing-page
    // destinations. Reconstruct the real Google Photo URL directly for that
    // shape instead of trying to treat it as absolute.
    let target: URL;
    if (rawUrl.startsWith("/api/v1/places/photo")) {
      const params = new URLSearchParams(rawUrl.split("?")[1] || "");
      const placeId = params.get("placeId");
      if (placeId) {
        const photo = await placePhoto(placeId, req.user as any);
        if (!photo) throw new NotFoundError("No photo for this place");
        res.setHeader("Content-Type", photo.type);
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.send(photo.body);
        return;
      }
      const ref = params.get("ref");
      if (!ref) throw new BadRequestError("Stored image URL is malformed");
      const w = Math.min(1600, Math.max(1, parseInt(params.get("w") || "400", 10) || 400));
      if (!config.GOOGLE_API_KEY) throw new BadRequestError("Image provider not configured");
      target = new URL(
        `https://maps.googleapis.com/maps/api/place/photo?maxwidth=${w}&photo_reference=${encodeURIComponent(ref)}&key=${config.GOOGLE_API_KEY}`,
      );
    } else {
      try {
        target = new URL(snapWikimediaThumb(rawUrl));
      } catch {
        throw new BadRequestError("Stored image URL is malformed");
      }
      if (target.protocol !== "https:") throw new BadRequestError("Only https URLs are allowed");
      if (!isAllowedImageHost(target.hostname)) throw new BadRequestError("Host not allowed");
    }

    // Unlike the avatar proxy above, Google's Places Photo endpoint
    // always answers with a 302 to its actual CDN URL — redirect:
    // "error" (right for direct-served avatar CDNs) throws on that,
    // live-confirmed as the cause of every Places-sourced image 500ing.
    // These URLs come only from our own DB, not user input, so
    // following the redirect isn't an SSRF risk the way it would be
    // for an open proxy taking an arbitrary client-supplied URL.
    // Timeout: a hung upstream held the landing page's image request open
    // for minutes (live: the second of 8 cards never answered).
    // Only a definite "this image is gone" (a 4xx other than 429) may hide
    // a destination; timeouts, quota refusals and network errors may clear.
    let definiteMiss = false;
    let softMiss = false;
    let quotaDenied = false;
    const fetchImage = async (url: string): Promise<globalThis.Response | null> => {
      if (
        new URL(url).hostname === "maps.googleapis.com" &&
        !(await takeGoogleQuota(req.user as any))
      ) {
        quotaDenied = true;
        softMiss = true;
        return null;
      }
      try {
        const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10_000) });
        if (r.ok && (r.headers.get("content-type") || "").startsWith("image/")) return r;
        if (r.status >= 400 && r.status < 500 && r.status !== 429) definiteMiss = true;
        else softMiss = true;
        return null;
      } catch {
        softMiss = true;
        return null;
      }
    };
    // A stored cover can go stale (expired Google photo ref, retired
    // Wikimedia size) — fall back to the destination's current Wikipedia
    // image rather than a broken landing card.
    const response =
      (await fetchImage(target.toString())) ??
      (await fallbackImageUrl(destination).then((u) => (u ? fetchImage(u) : null)));
    if (!response) {
      if (definiteMiss && !softMiss) {
        brokenDestinationImages.add(destination.trim().toLowerCase());
        topDestinationsCache = null;
      }
      // Per-user/per-visitor daily quota, not an upstream failure: caching it
      // globally would hide this destination's image from every OTHER visitor
      // for minutes because one visitor ran out.
      if (quotaDenied) {
        throw new TooManyRequestsError("Image quota reached — try again later");
      }
      // Negative-cache failures so reloads don't burn the rate-limit budget or
      // hammer upstream. Short TTL for soft/transient misses, longer for definite.
      const failTtl = definiteMiss && !softMiss ? 30 * 60 * 1000 : DEST_IMAGE_FAIL_TTL_MS;
      rememberImageFailure(destination.trim().toLowerCase(), failTtl);
      throw new BadRequestError("Failed to fetch image");
    }
    const contentType = response.headers.get("content-type")!;

    const buffer = Buffer.from(await response.arrayBuffer());
    // ponytail: in-memory, per instance, capped at 50 images (~few MB); fine at
    // this scale, move to a shared store if there are ever several instances.
    if (destinationImageBytes.size >= 50) {
      destinationImageBytes.delete(destinationImageBytes.keys().next().value!);
    }
    destinationImageBytes.set(destination, { body: buffer, type: contentType, at: Date.now() });
    destinationImageFailures.delete(destination.trim().toLowerCase());
    res.setHeader("Content-Type", contentType);
    // Public + long-lived: this is the same handful of images served
    // identically to every visitor, not per-user content.
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(buffer);
  },
);

// ─── Public endpoints (no auth) ───────────────────────────────────────────────

export const health = async (_req: Request, res: Response) => {
  const dbState = mongoose.connection.readyState;
  const dbStatus = dbState === 1 ? "connected" : dbState === 2 ? "connecting" : "disconnected";

  // 503 when the database is unreachable: nothing useful works without it, and
  // a 200 kept monitors and Render's restart logic from ever noticing. /ping
  // stays the plain "process is up" check.
  res.status(dbState === 1 ? 200 : 503).json({
    status: dbState === 1 ? "ok" : "degraded",
    services: {
      database: dbStatus,
      api: "ok",
    },
    uptime: Math.floor((Date.now() - startTime) / 1000),
    timestamp: new Date().toISOString(),
  });
};

export const ping = (_req: Request, res: Response) => {
  res.status(200).send("pong");
};

export const atlasHealth = async (_req: Request, res: Response) => {
  const { getHealthSnapshot } = await import("../agent/providerHealth");
  const { MODELS, MODEL_BASE_URLS } = await import("../agent/agentLoop");
  const providers = getHealthSnapshot(MODELS, MODEL_BASE_URLS);
  const anyHealthy = providers.some((p) => p.healthy);
  res.status(200).json({
    status: anyHealthy ? "ok" : "degraded",
    providers,
    timestamp: new Date().toISOString(),
  });
};

export const liveness = (_req: Request, res: Response) => {
  res.status(200).json({ status: "alive" });
};

export const readiness = (_req: Request, res: Response) => {
  const dbReady = mongoose.connection.readyState === 1;
  // Readiness is stricter as it's used for load balancing
  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? "ready" : "not_ready",
    database: dbReady ? "connected" : "disconnected",
  });
};

export const version = (_req: Request, res: Response) => {
  res.status(200).json({
    version: "2.0.0",
    env: config.NODE_ENV,
  });
};

// Nominatim (and occasionally Google Places) returns the same place twice
// for common queries — e.g. "Paris" comes back as "Paris, Île-de-France,
// France métropolitaine, France" two or three times with only whitespace/
// punctuation differences. Dedupe on a normalized display_name so the
// search-suggestion dropdown doesn't show visibly identical rows.
function dedupeByDisplayName<T extends { display_name?: string; lat?: string; lon?: string }>(
  results: T[],
): T[] {
  const seen = new Set<string>();
  return results.filter((r) => {
    const key = placeKey(r.display_name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Haversine, in km — good enough for ranking nearby results, not for
// anything requiring geodesic precision.
function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Sort by distance to a bias point when one's given, e.g. searching a chain
// name like "D-Mart" or "Domino's" otherwise returns branches from anywhere
// in the country in whatever order the geocoder felt like, no more useful
// than the nearest one. Nominatim's own viewbox param only nudges its
// ranking (soft preference), so an explicit sort is what actually guarantees
// nearest-first regardless of how it scored things internally.
function sortByDistanceIfBiased<T extends { lat?: string; lon?: string }>(
  results: T[],
  biasLat: number | null,
  biasLon: number | null,
): T[] {
  if (biasLat == null || biasLon == null) return results;
  return [...results].sort((a, b) => {
    const da = distanceKm(biasLat, biasLon, parseFloat(a.lat || "0"), parseFloat(a.lon || "0"));
    const db = distanceKm(biasLat, biasLon, parseFloat(b.lat || "0"), parseFloat(b.lon || "0"));
    return da - db;
  });
}

export const geocode = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const query = req.query.q as string;
  if (!query) throw new BadRequestError("Missing query parameter 'q'");
  const biasLat = req.query.lat ? parseFloat(req.query.lat as string) : null;
  const biasLon = req.query.lon ? parseFloat(req.query.lon as string) : null;
  // Unbounded (no bounded=1) — a soft ranking preference toward this
  // box, not a hard filter, so a legitimately relevant distant result
  // still shows up if nothing local matches.
  const viewboxParam =
    biasLat != null && biasLon != null
      ? `&viewbox=${biasLon - 0.5},${biasLat + 0.5},${biasLon + 0.5},${biasLat - 0.5}`
      : "";

  try {
    // addressdetails=1 asks Nominatim to break the result into a
    // city/state/country object instead of just the flat `display_name`
    // string -- without it, multiple same-named cities (e.g. three
    // different "Hyderabad"s) come back indistinguishable to the client,
    // since Nominatim's bare `name` field is just the short local name
    // with no region attached (live-reported: suggestion dropdown showing
    // "Hyderabad" three times with nothing to tell them apart).
    // `first=in`: ask for more, so an Indian match further down can lead the list.
    const indiaFirst = req.query.first === "in";
    const limit = indiaFirst ? 15 : 5;
    const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&q=${encodeURIComponent(query)}&limit=${limit}${viewboxParam}`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": config.USER_AGENT,
      },
    });

    if (!response.ok) throw new Error(`Nominatim returned ${response.status}`);

    const data = await response.json();
    if (Array.isArray(data) && data.length > 0) {
      const places = dedupeByDisplayName(sortByDistanceIfBiased(data, biasLat, biasLon));
      const isIndian = (p: any) => p.address?.country_code === "in";
      return res
        .status(200)
        .json(
          indiaFirst
            ? [...places.filter(isIndian), ...places.filter((p: any) => !isIndian(p))]
            : places,
        );
    }
    throw new Error("Nominatim returned no results");
  } catch (nominatimError: any) {
    console.warn(
      `[Geocode] Nominatim failed for "${query}", falling back to Google: ${nominatimError.message}`,
    );

    // Anonymous callers must not be able to run up the Google bill.
    if (!req.user) return res.json([]);

    const key = config.GOOGLE_API_KEY;
    if (!key) throw new Error("No geocoding fallback available");

    // Google's Geocoding API is a separate product from Places API and
    // isn't enabled on this GCP project (confirmed: REQUEST_DENIED /
    // "This API is not activated"). Places Text Search IS enabled and
    // already used successfully elsewhere in this codebase, and it
    // returns geometry.location for any query too — use that instead
    // of requiring a second API to be turned on.
    const gUrl = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(query)}&key=${key}`;
    const gRes = await googleFetch(gUrl, req.user as any);
    if (!gRes) return res.json([]);
    const gData = await gRes.json();

    if (gData.status !== "OK" || !Array.isArray(gData.results) || gData.results.length === 0) {
      console.warn(
        `[Geocode] Google fallback also failed for "${query}": ${gData.status} ${gData.error_message || ""}`,
      );
      return res.status(200).json([]);
    }

    const mapped = gData.results.map((r: any) => ({
      lat: String(r.geometry.location.lat),
      lon: String(r.geometry.location.lng),
      display_name: r.formatted_address,
      name: r.name,
    }));
    return res
      .status(200)
      .json(dedupeByDisplayName(sortByDistanceIfBiased(mapped, biasLat, biasLon)));
  }
});

// ─── Protected endpoints (auth required) ──────────────────────────────────────

const WEATHER_LAYERS = new Set([
  "clouds_new",
  "precipitation_new",
  "pressure_new",
  "wind_new",
  "temp_new",
]);

export const weatherProxy = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { layer, z, x, y } = req.params;
    const key = config.OPENWEATHER_API_KEY;
    if (!key) throw new BadRequestError("Weather API key missing");
    // Raw path pieces went straight into the upstream URL ("..", "%2F", "?"
    // reached any path on that host with our appid).
    if (!WEATHER_LAYERS.has(layer) || ![z, x, y].every((n) => /^\d{1,7}$/.test(n))) {
      throw new BadRequestError("Unknown weather tile");
    }

    const url = `https://tile.openweathermap.org/map/${layer}/${z}/${x}/${y}.png?appid=${key}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new BadRequestError("Failed to fetch tile");

    const buffer = await response.arrayBuffer();
    res.setHeader("Content-Type", "image/png");
    res.send(Buffer.from(buffer));
  },
);

// Hostnames this proxy will fetch on the user's behalf. Deliberately an
// allowlist, not a blocklist — the client only ever needs this for known
// OAuth-avatar CDNs (Google, GitHub), and an open proxy on an
// authenticated route is an SSRF vector into internal/cloud-metadata
// addresses otherwise.
const PROXY_IMAGE_ALLOWED_HOSTS = new Set([
  "lh3.googleusercontent.com",
  "avatars.githubusercontent.com",
]);

export const proxyImage = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const raw = String(req.query.url || "");
  if (!raw) throw new BadRequestError("url is required");

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    throw new BadRequestError("Invalid url");
  }

  if (target.protocol !== "https:") throw new BadRequestError("Only https URLs are allowed");
  if (!PROXY_IMAGE_ALLOWED_HOSTS.has(target.hostname))
    throw new BadRequestError("Host not allowed");

  const response = await fetch(target.toString(), { redirect: "error" });
  if (!response.ok) throw new BadRequestError("Failed to fetch image");

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.startsWith("image/"))
    throw new BadRequestError("Upstream did not return an image");

  const buffer = await response.arrayBuffer();
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.send(Buffer.from(buffer));
});

export const getProactiveInsights = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const destination = String(req.query.destination || req.query.city || "");
    if (!destination) return res.json({ insights: [], suggestedPackingItems: [] });
    const result = await aiUtils.getProactiveInsights(destination, []);
    res.json(result);
  },
);
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

export const latestCurrency = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const from = String(req.query.from || req.query.base || "USD").toUpperCase();
    const to = req.query.to
      ? String(req.query.to).toUpperCase()
      : req.query.symbols
        ? String(req.query.symbols).toUpperCase()
        : undefined;
    const amount = parseFloat(req.query.amount as string) || 1;

    // Frankfurter returns an error body (not caught as a normal JSON
    // response) for an unrecognized code, which previously surfaced as
    // a generic 500 "Internal server error" instead of a real 400 for
    // what is actually bad user input.
    if (!CURRENCY_CODE_RE.test(from) || (to && !CURRENCY_CODE_RE.test(to))) {
      throw new BadRequestError("Currency codes must be 3-letter ISO codes (e.g. USD, INR)");
    }

    if (to) {
      const url = `https://api.frankfurter.app/latest?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
      const response = await fetch(url, { headers: { "User-Agent": "TripMate/2.0.0" } });
      if (!response.ok) throw new Error("Currency service failed");
      const data = await response.json();
      const rate = (data.rates as Record<string, number>)?.[to] ?? 0;
      return res.status(200).json({
        rate,
        convertedAmount: Math.round(amount * rate * 100) / 100,
        currencyName: to,
        disclaimer: "Rates from European Central Bank via Frankfurter API",
      });
    }

    const url = `https://api.frankfurter.app/latest?from=${encodeURIComponent(from)}`;
    const response = await fetch(url, { headers: { "User-Agent": "TripMate/2.0.0" } });
    if (!response.ok) throw new Error("Currency service failed");
    const data = await response.json();
    res.status(200).json(data);
  },
);

export const currencyHistory = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const from = String(req.query.from || "USD").toUpperCase();
    const to = String(req.query.to || "EUR").toUpperCase();
    const days = Math.min(90, Math.max(7, parseInt(req.query.days as string) || 30));
    const start = new Date();
    start.setDate(start.getDate() - (days - 1));
    const startStr = start.toISOString().split("T")[0];
    const url = `https://api.frankfurter.app/${startStr}..?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const response = await fetch(url, { headers: { "User-Agent": "TripMate/2.0.0" } });
    if (!response.ok) throw new Error("Currency history service failed");
    const data = await response.json();
    const entries = Object.entries((data.rates || {}) as Record<string, Record<string, number>>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rates]) => ({
        date: new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        rate: rates[to] ?? 0,
      }));
    res.json(entries);
  },
);

export const convertCurrency = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { amount, from, to } = req.query;
    if (!amount || !from || !to) throw new BadRequestError("Missing required parameters");

    const result = await aiUtils.currency(
      Number(amount),
      String(from),
      String(to),
      new Date().toISOString(),
    );
    res.json(result);
  },
);

export const translateText = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { text, sourceLang, targetLang } = req.body;
    if (!text || !targetLang) throw new BadRequestError("Missing text or target language");

    const result = await aiUtils.translate(text, sourceLang || "auto", targetLang);
    res.json(result);
  },
);

export const getWeather = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const { city, location, lat, lon } = req.query;
  // Accept city, location, or lat/lon
  const queryCity = (city || location) as string | undefined;
  let query: string;
  if (queryCity) {
    query = queryCity;
  } else if (lat && lon) {
    query = `${lat},${lon}`;
  } else {
    throw new BadRequestError("Missing city, location, or coordinates");
  }

  const result = await aiUtils.weather(query);
  res.json(result);
});

const DEFAULT_SOS = {
  police: ANYWHERE_SOS,
  medical: ANYWHERE_SOS,
  fire: ANYWHERE_SOS,
  common: ANYWHERE_SOS,
};

async function detectCountryCode(location: string): Promise<string> {
  try {
    const isCoords = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(location.trim());
    let url: string;
    if (isCoords) {
      const [lat, lon] = location.split(",");
      url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`;
    } else {
      url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(location)}&limit=1&addressdetails=1`;
    }
    const r = await fetch(url, { headers: { "User-Agent": "TripMate/2.0.0" } });
    if (!r.ok) return "DEFAULT";
    const j = await r.json();
    const addr = isCoords ? j?.address : j?.[0]?.address;
    return (addr?.country_code || "DEFAULT").toUpperCase();
  } catch {
    return "DEFAULT";
  }
}

export const getEmergencyContacts = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    // Express already URL-decodes :query path params -- decoding again here
    // double-decodes (e.g. a literal "%20" in a place name becomes " ",
    // corrupting it), which is exactly what this line used to do.
    const location = req.params.query || String(req.query.location || req.query.q || "");
    if (!location) throw new BadRequestError("Missing location");

    const [services, countryCode] = await Promise.all([
      aiUtils.emergency(location),
      detectCountryCode(location),
    ]);

    const sos = COUNTRY_SOS[countryCode] || DEFAULT_SOS;
    res.json({
      services: services.map((s: any, i: number) => ({
        id: s.id || String(i),
        name: s.name,
        type: s.type,
        address: s.address || "",
        // Google Places Nearby Search doesn't return phone numbers,
        // so this used to default to the country's police
        // emergency number for every hospital/embassy/service
        // without one — a user tapping "Call" on a hospital with no
        // listed number would have called the police instead.
        phone: s.phone || "",
        distance: "—",
        // null, not 0: the national-numbers entry has no location, and 0,0
        // made the client show "9009.7 km" and route to the Gulf of Guinea.
        latitude: s.coordinates?.lat ?? null,
        longitude: s.coordinates?.lon ?? null,
      })),
      countryCode,
      sosNumbers: { police: sos.police, medical: sos.medical, fire: sos.fire, common: sos.common },
    });
  },
);

export const planTrip = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const closed = whenClosed(res);
  try {
    res.json(await aiUtils.planTrip(req.body, closed));
  } catch (error) {
    // Cancelled: nobody is waiting for an answer.
    if (!closed.aborted) throw error;
  }
});

export const reverseGeocode = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { lat, lon } = req.query;
    if (!lat || !lon) throw new BadRequestError("Missing lat or lon");

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`;
      const response = await fetch(url, {
        headers: { "User-Agent": config.USER_AGENT },
      });

      if (!response.ok) throw new Error(`Nominatim returned ${response.status}`);

      const data = await response.json();
      if (data && (data.display_name || data.address)) {
        return res.json(data);
      }
      throw new Error("Nominatim returned no result");
    } catch (nominatimError: any) {
      console.warn(
        `[ReverseGeocode] Nominatim failed for ${lat},${lon}, falling back to Google: ${nominatimError.message}`,
      );

      const key = config.GOOGLE_API_KEY;
      if (!key) throw new Error("No reverse-geocoding fallback available");

      // Same reasoning as geocode(): the Geocoding API isn't enabled on
      // this GCP project. Nearby Search (Places API, enabled) works for
      // a rough reverse-geocode too — take the closest place's vicinity.
      const gUrl = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lon}&radius=500&key=${key}`;
      const gRes = await googleFetch(gUrl, req.user as any);
      if (!gRes) return res.json({ display_name: "", lat, lon });
      const gData = await gRes.json();

      if (gData.status !== "OK" || !Array.isArray(gData.results) || gData.results.length === 0) {
        console.warn(
          `[ReverseGeocode] Google fallback also failed for ${lat},${lon}: ${gData.status} ${gData.error_message || ""}`,
        );
        return res.json({ display_name: "", lat, lon });
      }

      const top = gData.results[0];
      return res.json({
        lat: String(lat),
        lon: String(lon),
        display_name: top.vicinity || top.name || "",
      });
    }
  },
);
