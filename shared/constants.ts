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
  { value: "packing-updated", label: "Packing list changes" },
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
export type NotificationType = (typeof NOTIFICATION_TYPES)[number]["value"];

/** Longest first or last name we keep. */
export const NAME_MAX = 60;

/** More than any trip costs, in any currency we show; past it is a slip of the finger. */
export const MONEY_MAX = 10_000_000_000;

/** The longest trip and the biggest group, when a trip is made and when it is changed. */
export const DAYS_MAX = 365;
export const GROUP_MAX = 500;
