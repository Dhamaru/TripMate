import { useQuery } from "@tanstack/react-query";
import { COUNTRY_SOS } from "@shared/emergencyNumbers";
import { localLanguage } from "@shared/localPhrases";
import { useCountryOf } from "@/hooks/useCountryOf";
import { rateText } from "@/lib/currency";
import { guessHomeCurrency } from "@/lib/homeCurrency";
import { apiRequestJson } from "@/lib/queryClient";
import { fetchWeather, keptSince } from "@/lib/weather";

// Countries whose money the rate service covers. Anywhere else we say we don't know.
const EURO = "AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK";
export const CURRENCY: Record<string, string> = {
  ...Object.fromEntries(EURO.split(" ").map((c) => [c, "EUR"])),
  ...{ IN: "INR", US: "USD", GB: "GBP", JP: "JPY", CA: "CAD", AU: "AUD", CH: "CHF", CN: "CNY" },
  ...{ SG: "SGD", TH: "THB", ID: "IDR", MY: "MYR", AE: "AED", LK: "LKR", NP: "NPR", MV: "MVR" },
  ...{ VN: "VND", KR: "KRW", HK: "HKD", PH: "PHP", TR: "TRY", SA: "SAR", QA: "QAR", EG: "EGP" },
  ...{ NZ: "NZD", ZA: "ZAR", KE: "KES", BR: "BRL", MX: "MXN", SE: "SEK", NO: "NOK", DK: "DKK" },
  ...{ PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", IS: "ISK", IL: "ILS" },
};

/** Who measured this weather, or "" when the server could only estimate it. */
export const weatherSource = (weather: any): string =>
  ({ openweather: "OpenWeather", "fallback-route": "Open-Meteo" })[
    (weather?.current && weather.source) as string
  ] ?? "";

/** What our own tools know about a place. Whatever they don't know is left out. */
export function usePlaceFacts(place: string, enabled = true) {
  const { code, country, state, isFetching } = useCountryOf(place, enabled);
  const home = guessHomeCurrency();
  const money = CURRENCY[code];
  const { data: rate } = useQuery<{ rate: number }>({
    queryKey: ["/api/v1/currency", "before-you-go", money, home],
    queryFn: () => apiRequestJson("GET", `/api/v1/currency?from=${money}&to=${home}`),
    enabled: enabled && Boolean(money) && money !== home,
    retry: false,
  });
  const {
    data: weather,
    isError: weatherFailed,
    isLoading: weatherLoading,
    refetch: retryWeather,
  } = useQuery<any>({
    queryKey: ["/api/v1/weather", place, "metric"],
    queryFn: () => fetchWeather(place),
    enabled: enabled && Boolean(place),
    retry: false,
    staleTime: 30 * 60 * 1000,
  });
  const live = weatherSource(weather) ? weather.current : null;
  const kept = keptSince(weather);
  return {
    looking: isFetching,
    weatherFailed: weatherFailed && !weather,
    weatherLoading,
    retryWeather,
    country,
    /** True when there is nothing to exchange. */
    sameMoney: Boolean(money) && money === home,
    money: !money
      ? ""
      : money === home
        ? `${money}, same as you`
        : rate?.rate
          ? rateText(rate.rate, money, home)
          : money,
    weather: live
      ? `${Math.round(live.temperature)}°C, ${String(live.condition).toLowerCase()} ${kept ? `at ${kept}` : "now"}`
      : "",
    language: localLanguage(code, state),
    sos: COUNTRY_SOS[code]?.common ?? "",
  };
}
