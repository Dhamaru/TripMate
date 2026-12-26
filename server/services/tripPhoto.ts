// Photos for trips, best source first: hand-picked (in the client), Google until
// its daily limit, Wikipedia, then the plain poster. Only landscape pictures big enough for a
// banner, and only ones we can credit.

import mongoose from "mongoose";
import { TripModel, type ImageCredit } from "@shared/schema";
import { FUNERAL } from "@shared/handPicked";
import { config } from "../config";
import { bump, googleFetch, type QuotaUser } from "./billedQuota";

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
  imageCaption: string;
  imageCredit?: ImageCredit;
}

const wiki = async (host: string, params: Record<string, string>) =>
  (
    await fetch(
      `https://${host}/w/api.php?${new URLSearchParams({ action: "query", format: "json", ...params })}`,
      { headers: { "User-Agent": config.USER_AGENT }, signal: AbortSignal.timeout(8_000) },
    )
  ).json() as Promise<any>;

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
  if (!page?.pageimage) return null;

  const file = await wiki("commons.wikimedia.org", {
    titles: `File:${page.pageimage}`,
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
    imageCaption: page.title || place,
    imageCredit: { author, license, sourceUrl, ...(licenseUrl ? { licenseUrl } : {}) },
  };
}

// Google Text Search results by query text, so another photo of the same
// place doesn't pay for the same search again.
// ponytail: per-process, 300 entries, 7 days.
const searches = new Map<string, { at: number; results: any[] }>();
const SEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const PLACE_PHOTO = "/api/v1/places/photo?placeId=";
export const placePhotoUrl = (placeId: string) => `${PLACE_PHOTO}${encodeURIComponent(placeId)}`;

/** googleFetch() for photos, which stop first so that planning never runs out because of them. */
async function photoFetch(url: string, user?: QuotaUser, init?: RequestInit) {
  if (mongoose.connection.readyState !== 1) return null;
  const used = await bump("google:photos").catch(() => Infinity);
  return used > config.GOOGLE_DAILY_PHOTO_MAX ? null : googleFetch(url, user, init);
}

/** Places we have just chosen for someone signed in, whose trip may not be saved yet. */
const chosen = new Set<string>();

/** The best photo we can credit for a destination, or null for the plain poster. */
export async function findPhoto(
  destination: string,
  user?: QuotaUser,
  { skip = 0, google = true } = {},
): Promise<TripPhoto | null> {
  return (
    (google ? await googlePhoto(destination, skip, user).catch(() => null) : null) ??
    (await wikipediaPhoto(destination).catch(() => null))
  );
}

/** A landmark with a usable photo. Only its place ID is kept: Google's photo
 * references expire, and its terms allow storing nothing else. */
export async function googlePhoto(
  destination: string,
  skip = 0,
  user?: QuotaUser,
): Promise<TripPhoto | null> {
  const key = config.GOOGLE_API_KEY;
  if (!key) return null;
  for (const kind of [
    "tourist attraction landmark",
    "temple fort palace heritage site",
    "national park scenic viewpoint",
    "famous monument",
  ]) {
    const q = `${destination} ${kind}`;
    const hit = searches.get(q.toLowerCase());
    let results = hit && Date.now() - hit.at < SEARCH_TTL_MS ? hit.results : null;
    if (!results) {
      const res = await photoFetch(
        `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(q)}&type=tourist_attraction&key=${key}`,
        user,
      );
      if (!res) return null; // daily quota reached
      results = ((await res.json()).results || []) as any[];
      if (searches.size >= 300) searches.delete(searches.keys().next().value!);
      searches.set(q.toLowerCase(), { at: Date.now(), results });
    }
    const usable = results.filter(
      (p) =>
        p.place_id &&
        !FUNERAL.test(p.name ?? "") &&
        isBanner(p.photos?.[0]?.width, p.photos?.[0]?.height),
    );
    const place = usable[skip % usable.length];
    if (place) {
      if (chosen.size >= 300) chosen.delete(chosen.values().next().value!);
      chosen.add(place.place_id);
      return { imageUrl: placePhotoUrl(place.place_id), imageCaption: place.name || destination };
    }
  }
  return null;
}

export interface PlacePhoto {
  type: string;
  body: Buffer;
  credit: ImageCredit;
}
// ponytail: per-process, 100 photos, 24h; enough for one Render instance.
const photos = new Map<string, { at: number; photo: Promise<PlacePhoto | null> }>();
const PHOTO_TTL_MS = 24 * 60 * 60 * 1000;

/** Today's picture of a place, with who took it. Two billed calls, at most once a day each. */
export async function placePhoto(placeId: string, user?: QuotaUser): Promise<PlacePhoto | null> {
  if (!config.GOOGLE_API_KEY || !/^[\w-]{10,300}$/.test(placeId)) return null;
  const hit = photos.get(placeId);
  if (hit && Date.now() - hit.at < PHOTO_TTL_MS) return hit.photo;
  // The route is open to signed-out visitors of a shared trip. Only places we
  // chose for a trip may be looked up, so nobody can spend on others.
  const justChosen = !!user && chosen.has(placeId);
  if (!justChosen && !(await TripModel.exists({ imageUrl: placePhotoUrl(placeId) }))) return null;

  const photo = load(placeId, user).catch((err) => {
    console.warn("[tripPhoto] place photo failed:", (err as Error).message);
    return null;
  });
  if (photos.size >= 100) photos.delete(photos.keys().next().value!);
  photos.set(placeId, { at: Date.now(), photo });
  // Forget failures soon, but not at once: a page reload shouldn't pay again.
  void photo.then((p) => {
    if (!p) setTimeout(() => photos.delete(placeId), 5 * 60 * 1000).unref();
  });
  return photo;
}

async function load(placeId: string, user?: QuotaUser): Promise<PlacePhoto | null> {
  const key = config.GOOGLE_API_KEY;
  const details = await photoFetch(
    `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=photo&key=${key}`,
    user,
  );
  const list: any[] = (await details?.json())?.result?.photos ?? [];
  const pick = list.find((p) => isBanner(p.width, p.height));
  if (!pick?.photo_reference) return null;
  const image = await photoFetch(
    `https://maps.googleapis.com/maps/api/place/photo?maxwidth=1600&photo_reference=${encodeURIComponent(pick.photo_reference)}&key=${key}`,
    user,
    { redirect: "follow" },
  );
  const type = image?.headers.get("content-type") || "";
  if (!image?.ok || !type.startsWith("image/")) return null;
  const by = String(pick.html_attributions?.[0] ?? "");
  return {
    type,
    body: Buffer.from(await image.arrayBuffer()),
    credit: {
      author: plainText(by) || "Google Maps",
      license: "Google Maps",
      sourceUrl:
        safeUrl(by.match(/href="([^"]+)"/)?.[1]) ??
        `https://www.google.com/maps/place/?q=place_id:${placeId}`,
    },
  };
}
