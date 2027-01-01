const DOING: Record<string, string> = {
  get_trip_details: "Atlas is reading your trip",
  get_weather: "Atlas is checking the weather",
  search_places: "Atlas is looking for places",
  convert_currency: "Atlas is checking the rate",
  translate_text: "Atlas is translating",
  generate_packing_list: "Atlas is writing your packing list",
};

/** What Atlas is on, until its first words arrive. `tool` is the last one it used. */
export function TypingIndicator({ tool }: { tool?: string }) {
  return (
    <p className="text-muted-foreground" role="status" data-testid="atlas-doing">
      {DOING[tool ?? ""] ?? "Atlas is thinking"}
    </p>
  );
}
