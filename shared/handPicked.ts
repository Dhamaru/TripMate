// Destinations TripMate has its own photo for. The server skips the photo
// search for these; the pictures and credits live in client/lib/destinationPhoto,
// the WhatsApp cards in client/public/og.
export const HAND_PICKED = [
  "goa",
  "jaipur",
  "manali",
  "ooty",
  "pondicherry",
  "munnar",
  "varanasi",
  "hyderabad",
  "mumbai",
  "delhi",
  "bengaluru",
  "chennai",
  "agra",
  "udaipur",
  "vijayawada",
  "visakhapatnam",
  "paris",
  "tokyo",
  "bali",
  "dubai",
  "singapore",
  "bangkok",
  "london",
] as const;
type HandPicked = (typeof HAND_PICKED)[number];

/** Other names for the same place; Google's picker says "Puducherry". */
const ALSO: Record<string, HandPicked> = {
  puducherry: "pondicherry",
  udhagamandalam: "ooty",
  ootacamund: "ooty",
  banaras: "varanasi",
  benaras: "varanasi",
  benares: "varanasi",
  kashi: "varanasi",
  hydrabad: "hyderabad",
  hyderbad: "hyderabad",
  haidarabad: "hyderabad",
  bombay: "mumbai",
  bangalore: "bengaluru",
  madras: "chennai",
  bezawada: "vijayawada",
  vizag: "visakhapatnam",
  vishakhapatnam: "visakhapatnam",
  vishakapatnam: "visakhapatnam",
  visakapatnam: "visakhapatnam",
};
/** Ours are the famous ones; these words say a namesake is meant. */
export const ABROAD: readonly string[] = [
  "paris",
  "tokyo",
  "bali",
  "dubai",
  "singapore",
  "bangkok",
  "london",
];
const NAMESAKE =
  /\b(india|usa|united states|canada|texas|ontario|kentucky|ohio|tennessee|arkansas|maine|illinois|missouri|las vegas|rajasthan|haryana)\b/i;

export const HAND_PICKED_NAMES = [...HAND_PICKED, ...Object.keys(ALSO)];

/** "Goa, India" and "North Goa" both find Goa; "Goalpara" doesn't. */
export function handPicked(destination?: string): HandPicked | null {
  const words = (destination || "").toLowerCase().split(/[^\p{L}]+/u);
  // Our Hyderabad is the one with the Charminar.
  if (words.includes("pakistan") || words.includes("sindh")) return null;
  // The first one named: "Agra and Jaipur" shows Agra.
  const name = words.find((w) => HAND_PICKED_NAMES.includes(w));
  if (!name || (ABROAD.includes(name) && NAMESAKE.test(destination || ""))) return null;
  return ALSO[name] ?? (name as HandPicked);
}

/** Cremations and funerals, by any words that come with a photo: never shown.
 * No lookbehind here: older iPhones can't read it, and it would stop the whole app. */
export const FUNERAL =
  /cremat|funeral|(^|[^a-z])pyres?([^a-z]|$)|burning.{1,3}ghat|manikarnika.{0,25}ghat|harish?chandra.{1,3}ghat/i;
