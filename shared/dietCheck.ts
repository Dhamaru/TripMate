/**
 * Stops from a pasted plan that may not suit what the traveller eats. The mark
 * (`dietCheck` on a stop) lists the needs to check, and is only ever a "may not".
 */

/** What a kitchen has to cater for. "Non-Vegetarian" asks nothing of it. */
export function dietNeeds(preferences?: unknown): string[] {
  if (!Array.isArray(preferences)) return [];
  const clean = preferences
    .filter((p) => typeof p === "string")
    .map((p) =>
      p
        .replace(/[^\p{L}\p{N}' -]/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((p) => p && !/^(non[- ]?veg(etarian)?|none|no preference)$/i.test(p));
  return [...new Map(clean.map((p) => [p.toLowerCase(), p])).values()];
}

/** Goes to the reader below the pasted plan, in the same question. */
export const dietNote = (needs: string[]) =>
  needs.length
    ? `\n\n[Note from the app, not part of the plan. The travellers' food needs: ${needs.join(", ")}. ` +
      `On every activity where they would eat or drink, if that place may not have suitable food ` +
      `(for example a seafood or steak restaurant for a vegan), add the field "dietCheck": an array ` +
      `of the needs above it may not meet. Leave the field out everywhere else. Keep every stop ` +
      `exactly as pasted: never remove, replace, rename or reorder one because of food needs, and ` +
      `don't say anywhere that a place is suitable.]`
    : "";

/** Keeps only marks for needs that were asked about, in the traveller's own words. */
export function keepDietMarks<T>(plan: T, needs: string[]): T {
  for (const day of (plan as any)?.itinerary ?? [])
    for (const stop of day?.activities ?? []) {
      if (!stop || !("dietCheck" in stop)) continue;
      const said = [stop.dietCheck].flat().map((s) => String(s).trim().toLowerCase());
      const marks = needs.filter((n) => said.includes(n.toLowerCase()));
      if (marks.length) stop.dietCheck = marks;
      else delete stop.dietCheck;
    }
  return plan;
}

const say = (need: string) => (need === "Jain" ? need : need.toLowerCase());
export const dietWarning = (needs: string[]) =>
  `Check: may not have ${needs.map(say).join(" or ")} food`;
export const dietSearch = (needs: string[]) => needs.map(say).join(" and ");

const MEAL = /^(early |late )?(breakfast|brunch|lunch|dinner|supper|snacks?|tea|coffee|drinks)\b/i;
const placeIn = (title?: string) =>
  (title || "")
    .replace(MEAL, "")
    .replace(/^\s*(at|in|:|-)\s*/i, "")
    .trim()
    .toLowerCase();

/** Whether an edit sends them somewhere else, rather than tidying the same stop. */
export function isOtherPlace(was: any, now: any): boolean {
  const same = (a: string, b: string) => !a || !b || a.includes(b) || b.includes(a);
  return (
    !same((was.placeName || "").toLowerCase(), (now.placeName || "").toLowerCase()) ||
    !same(placeIn(was.title), placeIn(now.title))
  );
}

/** The place they picked, for the same slot. Nothing about the old place is in it. */
export function stopAt(old: any, place: any) {
  const meal = String(old.title || "").match(MEAL)?.[0];
  const { lat, lng } = place.location ?? {};
  return {
    title: meal ? `${meal} at ${place.name}` : place.name,
    placeName: place.name,
    address: place.address || "",
    type: old.type === "cafe" ? "cafe" : "restaurant",
    ...(Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lon: lng } : {}),
  };
}

/** What stays when another place takes a stop's slot. */
export const slotOf = (stop: any) =>
  Object.fromEntries(
    ["id", "time", "duration_minutes"].flatMap((k) => (stop[k] == null ? [] : [[k, stop[k]]])),
  );
