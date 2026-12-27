// The generator writes "restaurant", "museum" and so on; older trips use
// "food" and "culture". Both need a name here or they all read "Activity".
const LABEL: Record<string, string> = {
  travel: "Travel",
  transport: "Travel",
  hotel: "Stay",
  accommodation: "Stay",
  food: "Food",
  restaurant: "Food",
  cafe: "Cafe",
  sightseeing: "Sight",
  culture: "Culture",
  museum: "Museum",
  temple: "Temple",
  nature: "Nature",
  nightlife: "Night out",
  shopping: "Shopping",
  market: "Market",
};

const STAY =
  /^(check[- ]?in|check[- ]?out|stay at)\b|\b(hotel|hostel|resort|homestay|guest ?house|lodge)\b/i;
// "Lunch at the hotel" is lunch, and the Hôtel de Ville is a town hall.
const NOT_STAY =
  /\b(breakfast|lunch|dinner|brunch|tea|coffee|drinks|walk|tour|visit|near|from|to|de ville)\b/i;

/** Trips drafted before 27 December 2026 saved every hotel as "sightseeing". */
export function isStay(type: string, title = ""): boolean {
  if (type === "hotel" || type === "accommodation") return true;
  return (
    (type === "sightseeing" || type === "activity") &&
    STAY.test(title) &&
    !(NOT_STAY.test(title) && !/^(check[- ]?in|check[- ]?out|stay at)\b/i.test(title))
  );
}

export const stopLabel = (type: string, title?: string): string =>
  isStay(type, title) ? "Stay" : (LABEL[type] ?? "Activity");
