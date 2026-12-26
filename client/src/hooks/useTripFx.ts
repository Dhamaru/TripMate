import { useQuery } from "@tanstack/react-query";
import { normalizeCurrency } from "@shared/currency";
import { useCountryOf } from "@/hooks/useCountryOf";
import { CURRENCY } from "@/hooks/usePlaceFacts";
import { formatMoney, rateText } from "@/lib/currency";
import { guessHomeCurrency } from "@/lib/homeCurrency";
import { apiRequestJson } from "@/lib/queryClient";

/**
 * The second currency of a trip abroad: the money spent there, or your own when
 * the trip is already in local money. `other` is "" when one currency does.
 */
export function useTripFx(destination: string, tripCurrency?: string) {
  const own = normalizeCurrency(tripCurrency);
  const { code, isLoading } = useCountryOf(destination, true);
  const local = CURRENCY[code];
  const second = local && local !== own ? local : guessHomeCurrency();
  const other = isLoading || second === own ? "" : second;
  const { data, isError } = useQuery<{ rate: number; date?: string }>({
    queryKey: ["/api/v1/currency", "trip", other, own],
    queryFn: () => apiRequestJson("GET", `/api/v1/currency?from=${other}&to=${own}`),
    enabled: Boolean(other),
    retry: false,
    staleTime: 60 * 60 * 1000,
  });
  const rate = Number(data?.rate) || 0;
  const date = data?.date ? new Date(`${data.date}T00:00:00Z`) : null;
  return {
    own,
    other,
    failed: isError,
    /** Trip currency per one of `other`, or 0 when we don't have it. */
    rate,
    rates: rate ? { [other]: rate } : {},
    line: rate
      ? `${rateText(rate, other, own)}. Frankfurter's rate` +
        (date && !Number.isNaN(+date)
          ? ` of ${date.toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" })}.`
          : ".")
      : "",
    /** The same money in the other of the two, or "". */
    also: (amount: number, currency = own) =>
      !rate || (currency !== own && currency !== other)
        ? ""
        : currency === own
          ? `about ${formatMoney(amount / rate, other)}`
          : `about ${formatMoney(amount * rate, own)}`,
  };
}
