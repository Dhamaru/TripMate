// Photos for trips, best source first: hand-picked (in the client), Google until
// its daily limit, Wikipedia, a landmark on Wikipedia, then the plain poster. Only landscape pictures big enough for a
// banner, and only ones we can credit.

import mongoose from "mongoose";
import { TripModel, type ImageCredit } from "@shared/schema";
import { FUNERAL } from "@shared/handPicked";
import { config } from "../config";
import { isFood, isStay, isTravel } from "@shared/planned";
import { inReach, isStandIn, kmBetween } from "@shared/realPlaces";
import { bump, googleFetch, type QuotaUser } from "./billedQuota";
import { geocode } from "./transitEstimate";

const MIN_WIDTH = 1200;
const isBanner = (w?: number, h?: number) => !!w && !!h && w >= MIN_WIDTH && w > h;

/** Attribution arrives as HTML; keep the words. */
export function plainText(html: unknown): string {
  return String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}
const safeUrl = (url: unknown) => {
  const u = String(url ?? "").replace(/^(http:)?\/\//, "https://");
  return u.startsWith("https://") ? u : undefined;
};

export interface TripPhoto {
  imageUrl: string;
  /** Wikipedia's page title. Google's place names may not be stored. */
  imageCaption?: string;
  imageCredit?: ImageCredit;
}

/** A missing photo used to leave no trace of which step came up empty. */
const say = (destination: string, why: string) =>
  console.info(`[tripPhoto] ${destination.slice(0, 80)}: ${why}`);

const wiki = async (host: string, params: Record<string, string>): Promise<any> => {
  const res = await fetch(
    `https://${host}/w/api.php?${new URLSearchParams({ action: "query", format: "json", ...params })}`,
    { headers: { "User-Agent": config.USER_AGENT }, signal: AbortSignal.timeout(8_000) },
  );
  if (!res.ok) throw new Error(`${host} answered ${res.status}`);
  return res.json();
};

/** The article's own picture, if it is on Commons with an author and licence. */
export async function wikipediaPhoto(destination: string): Promise<TripPhoto | null> {
  const place = destination.split(",")[0].trim();
  const lead = async (title: string) => {
    const data = await wiki("en.wikipedia.org", {
      titles: title,
      redirects: "1",
      prop: "pageimages",
      piprop: "name",
    });
    return Object.values(data?.query?.pages ?? {})[0] as any;
  };
  let page: any;
  for (const title of new Set([destination, place])) {
    page = await lead(title);
    if (page?.pageimage) break;
  }
  if (!page?.pageimage) {
    const found = await wiki("en.wikipedia.org", {
      action: "opensearch",
      search: place,
      limit: "1",
    });
    if (found?.[1]?.[0]) page = await lead(found[1][0]);
  }
  return page?.pageimage ? commonsPhoto(page.pageimage, page.title || place) : null;
}

/** A picture on Commons, if it is a big landscape photo with an author and licence. */
async function commonsPhoto(name: string, caption: string): Promise<TripPhoto | null> {
  const file = await wiki("commons.wikimedia.org", {
    titles: `File:${name}`,
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "1280",
  });
  const info = (Object.values(file?.query?.pages ?? {})[0] as any)?.imageinfo?.[0];
  const meta = info?.extmetadata ?? {};
  const author = plainText(meta.Artist?.value);
  const license = plainText(meta.LicenseShortName?.value);
  const imageUrl = safeUrl(info?.thumburl)?.split("?")[0]; // drop tracking
  const sourceUrl = safeUrl(info?.descriptionurl);
  // Maps, flags and logos are PNG or SVG; photos are JPEG.
  if (info?.mime !== "image/jpeg" || !isBanner(info.width, info.height)) return null;
  if (!author || !license || !imageUrl || !sourceUrl) return null;
  const about = [sourceUrl, meta.ObjectName?.value, meta.ImageDescription?.value];
  if (FUNERAL.test([...about, meta.Categories?.value].join(" "))) return null;
  const licenseUrl = safeUrl(meta.LicenseUrl?.value);
  return {
    imageUrl,
    imageCaption: caption,
    imageCredit: { author, license, sourceUrl, ...(licenseUrl ? { licenseUrl } : {}) },
  };
}

export interface PhotoStop {
  title?: string;
  placeName?: string;
  type?: string;
  lat?: number;
  lon?: number;
}

/** The first of these articles with a photo we can use, the longest one first: the best known. */
async function landmarkPhoto(
  ask: Record<string, string>,
  fits: (at: { lat: number; lon: number }) => boolean = () => true,
): Promise<TripPhoto | null> {
  const data = await wiki("en.wikipedia.org", {
    redirects: "1",
    prop: "pageimages|coordinates|info",
    piprop: "name",
    pilimit: "50",
    colimit: "50",
    ...ask,
  });
  const pages = (Object.values(data?.query?.pages ?? {}) as any[])
    // Only a place has coordinates: not a list, a person or a dish.
    .filter((p) => p.pageimage && p.coordinates?.[0] && fits(p.coordinates[0]))
    .filter((p) => /\.jpe?g$/i.test(p.pageimage) && !FUNERAL.test(p.title))
    .sort((a, b) => (b.length || 0) - (a.length || 0));
  for (const p of pages.slice(0, 5)) {
    const photo = await commonsPhoto(p.pageimage, p.title);
    if (photo) return photo;
  }
  return null;
}

/** A sight from the trip's own plan that has an article, in the place the trip goes to. */
async function stopPhoto(destination: string, stops: PhotoStop[]): Promise<TripPhoto | null> {
  const sights = stops.filter((s) => !isFood(s) && !isStay(s) && !isTravel(s));
  const names = sights
    .map((s) => (s.placeName || s.title || "").replace(/[|#<>[\]{}]/g, " ").trim())
    .filter((n) => n.length < 100 && !isStandIn(n, destination));
  if (!names.length) return null;
  const pins = sights.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
  const area = await geocode(destination).catch(() => null);
  // Another place can share the name, so the article must be about one near here.
  return landmarkPhoto(
    { titles: [...new Set(names)].slice(0, 50).join("|") },
    (at) =>
      pins.some((s) => kmBetween({ lat: s.lat!, lon: s.lon! }, at) < 50) ||
      (!!area && inReach(at, area)),
  );
}

/** Every country's article leads with its flag, so take one of its landmarks instead. */
async function countryPhoto(destination: string): Promise<TripPhoto | null> {
  const data = await wiki("en.wikipedia.org", {
    titles: destination,
    redirects: "1",
    prop: "pageimages",
    piprop: "name",
  });
  const page = Object.values(data?.query?.pages ?? {})[0] as any;
  if (!/^Flag[ _]of[ _]/i.test(page?.pageimage ?? "")) return null;
  for (const kind of ["World Heritage Sites in", "National parks of", "Tourist attractions in"])
    for (const the of ["", "the "]) {
      const photo = await landmarkPhoto({
        generator: "categorymembers",
        gcmtitle: `Category:${kind} ${the}${page.title}`,
        gcmnamespace: "0",
        gcmlimit: "50",
      });
      if (photo) return photo;
    }
  return null;
}

/** Free photos, best first: the place itself, a sight on the plan, then the country's. */
async function freePhoto(destination: string, stops: PhotoStop[] = []) {
  for (const [step, look] of [
    ["article", () => wikipediaPhoto(destination)],
    ["plan", () => stopPhoto(destination, stops)],
    ["country", () => countryPhoto(destination)],
  ] as const) {
    try {
      const photo = await look();
      if (photo) return photo;
      say(destination, `Wikipedia has no usable photo (${step})`);
    } catch (err) {
      say(destination, `Wikipedia failed (${step}): ${(err as Error).message}`);
    }
  }
  return null;
}

const PLACE_PHOTO = "/api/v1/places/photo?placeId=";
export const placePhotoUrl = (placeId: string) => `${PLACE_PHOTO}${encodeURIComponent(placeId)}`;

/** Reserve photo calls, which stop first so that planning never runs out because of them. */
async function takePhotoCalls(calls: number) {
  if (mongoose.connection.readyState !== 1) return false;
  return (
    (await bump("google:photos", calls).catch(() => Infinity)) <= config.GOOGLE_DAILY_PHOTO_MAX
  );
}

// The places found for a destination, by ID. Google's terms allow keeping an ID
// and nothing else: no names, no photo references, no pictures.
// ponytail: per-process, 300 destinations.
const placeIds = new Map<string, string[]>();

/** The best photo we can credit for a destination, or null for the plain poster. */
export async function findPhoto(
  destination: string,
  user?: QuotaUser,
  { skip = 0, stops = [] as PhotoStop[] } = {},
): Promise<TripPhoto | null> {
  const google = await googlePhoto(destination, skip, user).catch((err) => {
    say(destination, `Google failed: ${(err as Error).name}`);
    return null;
  });
  return google ?? freePhoto(destination, stops);
}

/** A landmark with a usable photo. One paid search, the first time a destination is asked for. */
export async function googlePhoto(
  destination: string,
  skip = 0,
  user?: QuotaUser,
): Promise<TripPhoto | null> {
  const key = config.GOOGLE_API_KEY;
  if (!key) return null;
  const name = destination.trim().toLowerCase();
  let ids = placeIds.get(name);
  if (!ids) {
    ids = [];
    for (const kind of [
      "tourist attraction landmark",
      "temple fort palace heritage site",
      "national park scenic viewpoint",
      "famous monument",
    ]) {
      const q = encodeURIComponent(`${destination} ${kind}`);
      if (!(await takePhotoCalls(1))) {
        say(destination, "past Google's daily photo limit");
        return null;
      }
      const res = await googleFetch(
        `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${q}&type=tourist_attraction&key=${key}`,
        user,
      );
      if (!res?.ok) {
        say(destination, `Google search ${res ? `answered ${res.status}` : "is past its limit"}`);
        return null;
      }
      const data = await res.json();
      // Refused or failed is not the same as "nothing there": don't remember it.
      if (data.status && !["OK", "ZERO_RESULTS"].includes(data.status)) {
        say(destination, `Google search said ${data.status}`);
        return null;
      }
      ids = ((data.results || []) as any[])
        .filter(
          (p) =>
            p.place_id &&
            !FUNERAL.test(p.name ?? "") &&
            isBanner(p.photos?.[0]?.width, p.photos?.[0]?.height),
        )
        .map((p) => String(p.place_id));
      if (ids.length) break;
    }
    if (placeIds.size >= 300) placeIds.delete(placeIds.keys().next().value!);
    placeIds.set(name, ids);
  }
  return ids.length ? { imageUrl: placePhotoUrl(ids[skip % ids.length]) } : null;
}

/** What the browser shows: a picture address, or Google's picture itself, and its credit. */
export type PlacePhoto = ImageCredit & { src: string };

/**
 * A place's picture, with who took it. Fetched for each view: Google allows no
 * copy, so two paid calls. Past the daily limit, or if Google has none, it is
 * Wikipedia's picture of the destination, for signed-out visitors too.
 */
export async function placePhoto(placeId: string, user?: QuotaUser): Promise<PlacePhoto | null> {
  if (!/^[\w-]{10,300}$/.test(placeId)) return null;
  // The route is open to signed-out visitors of a shared trip. Only places we
  // chose for a trip may be looked up, so nobody can spend on others.
  const trip = await TripModel.findOne({ imageUrl: placePhotoUrl(placeId) })
    .select("destination itinerary")
    .lean();
  const destination =
    trip?.destination ?? (user && [...placeIds].find(([, ids]) => ids.includes(placeId))?.[0]);
  if (!destination) return null;

  const google = await load(placeId, user).catch((err) => {
    console.warn("[tripPhoto] place photo failed:", (err as Error).message);
    return null;
  });
  if (google) return google;
  const wikipedia = await freePhoto(
    destination,
    trip?.itinerary?.flatMap((d) => (d.activities ?? []) as PhotoStop[]),
  );
  return wikipedia?.imageCredit ? { ...wikipedia.imageCredit, src: wikipedia.imageUrl } : null;
}

async function load(placeId: string, user?: QuotaUser): Promise<PlacePhoto | null> {
  const key = config.GOOGLE_API_KEY;
  if (!key) return null;
  // Both or neither: details alone would be paid for and show nothing.
  if (!(await takePhotoCalls(2))) return null;
  const details = await googleFetch(
    `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=photo&key=${key}`,
    user,
  );
  const list: any[] = (await details?.json())?.result?.photos ?? [];
  const pick = list.find((p) => isBanner(p.width, p.height));
  if (!pick?.photo_reference) return null;
  const image = await googleFetch(
    `https://maps.googleapis.com/maps/api/place/photo?maxwidth=1600&photo_reference=${encodeURIComponent(pick.photo_reference)}&key=${key}`,
    user,
    { redirect: "follow" },
  );
  const type = image?.headers.get("content-type") || "";
  if (!image?.ok || !type.startsWith("image/")) return null;
  const by = String(pick.html_attributions?.[0] ?? "");
  const body = Buffer.from(await image.arrayBuffer()).toString("base64");
  return {
    src: `data:${type};base64,${body}`,
    author: plainText(by) || "Google Maps",
    license: "Google Maps",
    sourceUrl:
      safeUrl(by.match(/href="([^"]+)"/)?.[1]) ??
      `https://www.google.com/maps/place/?q=place_id:${placeId}`,
  };
}
