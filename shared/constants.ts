// Runtime constants shared by client and server. Keep this file free of
// imports: anything the browser imports from shared/schema.ts pulls in
// mongoose and bson (1.3MB in the entry bundle, found 2026-11-04).

export const NOTIFICATION_TYPES = [
  { value: "collaborator-invite", label: "Added to a trip" },
  { value: "collaborator-removed", label: "Removed from a trip" },
  { value: "member-status", label: "Friends joining, dropping out or coming back" },
  { value: "vote-updated", label: "New votes" },
  { value: "itinerary-updated", label: "Itinerary changes" },
  { value: "expense-updated", label: "Expense changes" },
  { value: "packing-updated", label: "A new packing list" },
  { value: "journal-updated", label: "Journal entries" },
  { value: "recap-generated", label: "Trip recaps" },
  { value: "trip-updated", label: "Trip detail changes" },
  { value: "trip-reminder", label: "Trip reminders" },
] as const;
/** The kinds a friend who only votes can get. Never money, journal or packing. */
export const FRIEND_NOTIFICATION_TYPES: readonly string[] = [
  "collaborator-invite",
  "collaborator-removed",
  "member-status",
  "vote-updated",
  "itinerary-updated",
  "trip-reminder",
];
/** Their own words name a friend and the trip at most. Any other kind can hold a price,
 *  a stop, a journal title or what's packed. */
const FINE_ON_A_LOCKED_SCREEN: readonly string[] = [
  "collaborator-invite",
  "collaborator-removed",
  "member-status",
  "vote-updated",
  "announcement",
];
/** What an alert may show where anyone can read it: a locked phone, or a PC's corner. */
export const lockScreenText = (n: { type: string; message: string; count?: number }): string =>
  FINE_ON_A_LOCKED_SCREEN.includes(n.type)
    ? n.message
    : n.type === "trip-reminder"
      ? "Open TripMate for the details."
      : `Open TripMate to see ${(n.count ?? 1) > 1 ? `${n.count} changes` : "what changed"}.`;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number]["value"];

/** Longest first or last name we keep. */
export const NAME_MAX = 60;

/** More than any trip costs, in any currency we show; past it is a slip of the finger. */
export const MONEY_MAX = 10_000_000_000;

/** The longest trip and the biggest group, when a trip is made and when it is changed. */
export const DAYS_MAX = 365;
/** Cities on one trip. */
export const PLACES_MAX = 5;
export const GROUP_MAX = 500;
