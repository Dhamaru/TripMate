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
  const home = guessHomeCurrency();
  const second = local && local !== own ? local : home;
  const other = !destination || isLoading || second === own ? "" : second;
  const { data, isError } = useQuery<{ rate: number; date?: string }>({
    queryKey: ["/api/v1/currency", "trip", other, own],
    queryFn: () => apiRequestJson("GET", `/api/v1/currency?from=${other}&to=${own}`),
    enabled: Boolean(other),
    retry: false,
    staleTime: 60 * 60 * 1000,
  });
  const rate = Number(data?.rate) || 0;
  // People think in their own money, so it leads even when the trip is kept in local money.
  const lead = rate && other === home ? other : own;
  const inMoney = (amount: number, from: string, to: string) =>
    formatMoney(from === to ? amount : from === own ? amount / rate : amount * rate, to);
  const known = (currency: string) => currency === own || (rate > 0 && currency === other);
  const main = (amount: number, currency = own) =>
    known(currency) ? inMoney(amount, currency, lead) : formatMoney(amount, currency);
  const beside = (amount: number, currency = own) =>
    rate && known(currency) ? inMoney(amount, currency, lead === own ? other : own) : "";
  const date = data?.date ? new Date(`${data.date}T00:00:00Z`) : null;
  return {
    own,
    other,
    abroad: Boolean(code) && code !== "IN",
    failed: isError,
    /** Trip currency per one of `other`, or 0 when we don't have it. */
    rate,
    rates: rate ? { [other]: rate } : {},
    line: rate
      ? `${lead === own ? rateText(rate, other, own) : rateText(1 / rate, own, other)}. Frankfurter's rate` +
        (date && !Number.isNaN(+date)
          ? ` of ${date.toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" })}.`
          : ".")
      : "",
    /** An amount in your own money, "₹4,970". The trip's money when there's no rate. */
    main,
    /** The same amount in the other currency, "€50", or "". */
    beside,
    /** "₹4,970 (€50)", or just the one when there's no rate. */
    both: (amount: number, currency = own) =>
      main(amount, currency) + (beside(amount, currency) && ` (${beside(amount, currency)})`),
    /** The same money in the other of the two, or "". */
    also: (amount: number, currency = own) =>
      !rate || (currency !== own && currency !== other)
        ? ""
        : currency === own
          ? `about ${formatMoney(amount / rate, other)}`
          : `about ${formatMoney(amount * rate, own)}`,
  };
}
