import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import type { PlaceSuggestion } from "@/hooks/usePlaceSuggestions";
import type { Coords } from "@/hooks/useUserLocation";

export interface NearbyPlace extends PlaceSuggestion {
  location: { lat: number; lng: number };
  /** A street or door number, so its pin may be a little off. */
  rough: boolean;
}

/** A door number, "12 Church Road" or "4-56/1 MG Road": the pin may be a few doors off. */
export const startsWithNumber = (text: string) => /^\s*(no\.?\s*|#\s*)?\d/i.test(text);

/**
 * Places as you type, from openrouteservice, nearest `near` first and in its country.
 * Not Google's: its places may not be shown on a map that isn't Google's.
 */
export function useNearbyPlaces(query: string, near: Coords | null | undefined) {
  const text = query.trim();
  const [found, setFound] = useState<{
    for: string;
    places: NearbyPlace[];
    /** Said instead of a list. */
    problem: string;
  }>({ for: "", places: [], problem: "" });

  useEffect(() => {
    if (text.length < 3) return setFound({ for: "", places: [], problem: "" });
    const stop = new AbortController();
    const t = setTimeout(async () => {
      let places: NearbyPlace[] = [];
      let problem = "";
      try {
        const res = await apiRequest(
          "POST",
          "/api/v1/directions/places",
          { text, near: near ? { lat: near.lat, lon: near.lon } : null },
          15_000,
          stop.signal,
        );
        const body = await res.json().catch(() => null);
        if (res.ok && Array.isArray(body?.items)) {
          places = body.items;
          if (!places.length)
            problem = body.country ? `Nothing found in ${body.country}.` : "Nothing found.";
        } else if (res.status === 429) problem = "Too many searches. Wait a minute.";
        else problem = "Suggestions aren't working right now.";
      } catch {
        problem = "Suggestions need a connection.";
      }
      if (!stop.signal.aborted) setFound({ for: text, places, problem });
    }, 400);
    return () => {
      clearTimeout(t);
      stop.abort();
    };
    // A new reading of the same spot is not a new search.
  }, [text, near?.lat.toFixed(2), near?.lon.toFixed(2)]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    places: found.places,
    problem: found.for === text ? found.problem : "",
    isLoading: text.length >= 3 && found.for !== text,
  };
}
