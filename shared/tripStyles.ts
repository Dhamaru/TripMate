/** The kinds of trip, under the one name each has everywhere. */
export const TRIP_STYLES = [
  { id: "adventure", name: "Adventure", caption: "Trails and thrills" },
  { id: "relaxed", name: "Relaxed", caption: "Slow and easy" },
  { id: "cultural", name: "Cultural", caption: "Sights and stories" },
  { id: "culinary", name: "Food", caption: "Eat everything" },
] as const;

// Saved by older versions, and by plans people paste in.
const SAME: Record<string, string> = { culture: "cultural", food: "culinary", relaxing: "relaxed" };

// Budget levels the server also accepts as a style.
const OTHERS: Record<string, string> = { budget: "Budget", luxury: "Luxury", family: "Family" };

/** "Food and Relaxed" for a trip's saved styles, or "Mixed" when none was picked. */
export function tripStyleName(trip: { travelStyle?: string; travelStyles?: string[] }): string {
  const ids = trip.travelStyles?.length ? trip.travelStyles : [trip.travelStyle ?? ""];
  const names = ids.flatMap((id) => {
    const key = String(id).trim().toLowerCase();
    return TRIP_STYLES.find((s) => s.id === (SAME[key] ?? key))?.name ?? OTHERS[key] ?? [];
  });
  return new Intl.ListFormat("en").format([...new Set(names)]) || "Mixed";
}
