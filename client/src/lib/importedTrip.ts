import { newRow, toPlaces, type CityRow } from "@/components/trip/PlacesEditor";
import { placesFromDays } from "@shared/places";

interface ImportForm {
  scheduleText: string;
  startDate: string;
  groupSize: string;
  budget: string;
  currency: string;
}

/** The cities and their days, to tell whether they've been changed. */
export const citiesText = (rows: CityRow[]) => rows.map((r) => `${r.name}:${r.days}`).join("|");

/** A pasted plan with the cities found in it, to check before saving. Unchanged if there's one. */
export function withCities(plan: any) {
  const { places, others } = placesFromDays(plan.itinerary);
  if (places.length < 2) return plan;
  const cities: CityRow[] = places.map((p) => newRow({ name: p.name, days: String(p.days) }));
  return { ...plan, cities, others, asRead: citiesText(cities) };
}

/** A pasted plan, as read by Atlas, turned into the trip to save. */
export const importedTrip = (parsed: any, form: ImportForm, dietaryPreferences: string[]) => ({
  // Names only: "from the hotel" isn't where they set off.
  origin: form.scheduleText.match(/\bfrom\s+((?:\p{Lu}[\p{L}\p{M}]+ ?)+)/u)?.[1].trim() || "",
  destination:
    parsed.cities?.[0].name.trim() ||
    parsed.destination ||
    placesFromDays(parsed.itinerary).places[0]?.name ||
    "Multi-city Trip",
  places: parsed.cities?.length > 1 ? toPlaces(parsed.cities) : undefined,
  budget: form.budget ? parseFloat(form.budget) : undefined,
  days: parsed.itinerary.length,
  groupSize: parseInt(form.groupSize) || 1,
  travelStyle: "standard" as const,
  currency: form.currency || "INR",
  dietaryPreferences,
  status: "planning" as const,
  // The date they typed beats the one read from the text.
  startDate: form.startDate || parsed.startDate || undefined,
  notes: parsed.notes || "",
  // Spread ...day first so the enrichment pass's day-level fields
  // (theme, location, wakeUpTime, headlineExperience,
  // departureReminder, dayBudget, weatherNote) survive.
  itinerary: parsed.itinerary.map((day: any, idx: number) => ({
    ...day,
    dayIndex: idx,
    day: day.day || idx + 1,
    date: day.date || undefined,
    activities: (day.activities || []).map((act: any) => ({
      ...act,
      title: act?.title || "Activity",
      address: act?.address || act?.to || act?.from || "",
    })),
  })),
});
