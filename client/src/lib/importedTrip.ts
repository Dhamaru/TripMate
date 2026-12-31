interface ImportForm {
  scheduleText: string;
  startDate: string;
  groupSize: string;
  budget: string;
  currency: string;
}

/** A pasted plan, as read by Atlas, turned into the trip to save. */
export const importedTrip = (parsed: any, form: ImportForm, dietaryPreferences: string[]) => ({
  // Names only: "from the hotel" isn't where they set off.
  origin: form.scheduleText.match(/\bfrom\s+((?:\p{Lu}[\p{L}\p{M}]+ ?)+)/u)?.[1].trim() || "",
  destination: parsed.destination || "Multi-city Trip",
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
