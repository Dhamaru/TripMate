import { useQuery } from "@tanstack/react-query";
import { apiRequestJson } from "@/lib/queryClient";

/** "India" for "IN", or "" when it isn't a country code. */
export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return new Intl.DisplayNames("en", { type: "region" }).of(code) ?? code;
}

/** Which country a place is in, from the free place lookup. */
export function useCountryOf(place: string, enabled: boolean) {
  const query = useQuery<any[]>({
    queryKey: ["/api/v1/geocode", place],
    queryFn: () => apiRequestJson("GET", `/api/v1/geocode?q=${encodeURIComponent(place)}`),
    enabled: enabled && Boolean(place),
    retry: false,
  });
  const first = Array.isArray(query.data) ? query.data[0] : undefined;
  const address = first?.address;
  const code = String(address?.country_code ?? "").toUpperCase();
  return {
    ...query,
    code,
    country: countryName(code),
    state: String(address?.state ?? ""),
    lat: first?.lat ? Number(first.lat) : undefined,
  };
}
