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
  /** Wikipedia's page title. Google's place names may not be stored. */
  imageCaption?: string;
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
  { skip = 0 } = {},
): Promise<TripPhoto | null> {
  return (
    (await googlePhoto(destination, skip, user).catch(() => null)) ??
    (await wikipediaPhoto(destination).catch(() => null))
  );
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
      if (!(await takePhotoCalls(1))) return null;
      const res = await googleFetch(
        `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${q}&type=tourist_attraction&key=${key}`,
        user,
      );
      if (!res?.ok) return null;
      const data = await res.json();
      // Refused or failed is not the same as "nothing there": don't remember it.
      if (data.status && !["OK", "ZERO_RESULTS"].includes(data.status)) return null;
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
    .select("destination")
    .lean();
  const destination =
    trip?.destination ?? (user && [...placeIds].find(([, ids]) => ids.includes(placeId))?.[0]);
  if (!destination) return null;

  const google = await load(placeId, user).catch((err) => {
    console.warn("[tripPhoto] place photo failed:", (err as Error).message);
    return null;
  });
  if (google) return google;
  const wikipedia = await wikipediaPhoto(destination).catch(() => null);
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
