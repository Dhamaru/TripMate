import { TripModel, UserModel } from "@shared/schema";
import logger from "../logger";

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The three places we hold a licensed photo for; each file carries its credit.
const PHOTO = /\b(goa|jaipur|manali)\b/i;

const day = (d: Date, month = true) =>
  d.toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    ...(month ? { month: "long" } : {}),
  });

function when(days?: number, start?: Date | null, end?: Date | null): string {
  const length = days ? `${days} ${days === 1 ? "day" : "days"}` : "";
  if (!start) return length;
  if (!end || end <= start) return [day(start), length].filter(Boolean).join(", ");
  const from = day(start, start.getUTCMonth() !== end.getUTCMonth());
  return [`${from} to ${day(end)}`, length].filter(Boolean).join(", ");
}

/**
 * Adds a link preview to the page served at /join/:token, for WhatsApp and
 * other apps that read the HTML without running it. It says no more than the
 * public invite preview does: place, dates and the owner's first name. Every
 * other page, and any invite that's expired, off or unknown, gets the plain card.
 */
export async function withInvitePreview(
  html: string,
  path: string,
  origin: string,
): Promise<string> {
  const token = /^\/join\/([\w-]{6,64})\/?(?:\?.*)?$/.exec(path)?.[1];
  if (!path.startsWith("/join/")) return html;

  let title = "You're invited to a trip";
  let text = "Open the link to see the plan and vote. No account needed.";
  let image = "trip";
  try {
    const trip =
      token &&
      (await TripModel.findOne(
        { inviteToken: token, inviteEnabled: true },
        "userId destination days startDate endDate inviteExpiresAt",
      ).lean());
    const expired =
      trip && trip.inviteExpiresAt && new Date(trip.inviteExpiresAt).getTime() < Date.now();
    if (trip && !expired) {
      const owner = await UserModel.findById(trip.userId).select("firstName").lean();
      const name = String(owner?.firstName || "")
        .trim()
        .split(/\s+/)[0]
        .slice(0, 24);
      const place = String(trip.destination || "a trip").slice(0, 80);
      title = name ? `${place} with ${name}. Are you in?` : `${place}. Are you in?`;
      const dates = when(
        trip.days,
        trip.startDate && new Date(trip.startDate),
        trip.endDate && new Date(trip.endDate),
      );
      text = [dates && `${dates}.`, "See the plan and vote. No account needed."]
        .filter(Boolean)
        .join(" ");
      image = PHOTO.exec(place)?.[1].toLowerCase() ?? image;
    }
  } catch (err) {
    // A preview is never worth failing the page for.
    logger.warn(`[openGraph] invite preview skipped: ${(err as Error)?.message}`);
  }

  const tags = {
    "og:type": "website",
    "og:site_name": "TripMate",
    "og:title": title,
    "og:description": text,
    "og:url": `${origin}${path.split("?")[0]}`,
    // Chat apps cache by address and WhatsApp crops to the centre square, so a
    // changed card needs a new name and its text inside the middle 630px.
    "og:image": `${origin}/og/${image === "trip" ? "trip-v3" : `${image}-v2`}.jpg`,
    "og:image:width": "1200",
    "og:image:height": "630",
    "og:image:alt": title,
  };
  const head = [
    ...Object.entries(tags).map(([k, v]) => `<meta property="${k}" content="${escapeHtml(v)}" />`),
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="robots" content="noindex" />`,
  ].join("\n    ");
  // Function replacers: a "$&" in a destination must stay plain text.
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
    .replace(
      /<meta name="description"[^>]*>/,
      () => `<meta name="description" content="${escapeHtml(text)}" />`,
    )
    .replace("</head>", () => `  ${head}\n  </head>`);
}
