// Destinations TripMate has its own photo for. The server skips the photo
// search for these; the pictures and credits live in client/lib/destinationPhoto.
export const HAND_PICKED = ["goa", "jaipur", "manali"] as const;

/** "Goa, India" and "North Goa" both find Goa; "Goalpara" doesn't. */
export function handPicked(destination?: string) {
  const words = (destination || "").toLowerCase().split(/[^\p{L}]+/u);
  return HAND_PICKED.find((k) => words.includes(k)) ?? null;
}
