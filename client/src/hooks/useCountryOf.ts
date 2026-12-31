import { useQueries, useQuery } from "@tanstack/react-query";
import { apiRequestJson } from "@/lib/queryClient";

/** "India" for "IN", or "" when it isn't a country code. */
export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return new Intl.DisplayNames("en", { type: "region" }).of(code) ?? code;
}

const lookUp = (place: string, enabled: boolean) => ({
  queryKey: ["/api/v1/geocode", place],
  queryFn: () => apiRequestJson<any[]>("GET", `/api/v1/geocode?q=${encodeURIComponent(place)}`),
  enabled: enabled && Boolean(place),
  retry: false as const,
});

function read(data: any[] | undefined) {
  const first = Array.isArray(data) ? data[0] : undefined;
  const address = first?.address;
  const code = String(address?.country_code ?? "").toUpperCase();
  return {
    code,
    country: countryName(code),
    state: String(address?.state ?? ""),
    lat: first?.lat ? Number(first.lat) : undefined,
    lon: first?.lon ? Number(first.lon) : undefined,
  };
}

/** Which country a place is in, from the free place lookup. */
export function useCountryOf(place: string, enabled: boolean) {
  const query = useQuery<any[]>(lookUp(place, enabled));
  return { ...query, ...read(query.data) };
}

/** The same for each city of a trip. */
export function useCountriesOf(places: string[], enabled: boolean) {
  const queries = useQueries({ queries: places.map((p) => lookUp(p, enabled)) });
  return queries.map((q, i) => ({
    place: places[i],
    isFetching: q.isFetching,
    refetch: q.refetch,
    ...read(q.data),
  }));
}
