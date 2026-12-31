import { useQueries } from "@tanstack/react-query";
import { fetchWeather } from "@/lib/weather";
import { cityNames, sameCity } from "@shared/places";

/** Each city's weather, asked for once however many days are spent there. */
export function useCityWeather(
  trip: Parameters<typeof cityNames>[0],
  enabled: boolean,
): { weatherOf: (city: string) => any; failed: string[]; retry: () => void } {
  const cities = cityNames(trip);
  const answers = useQueries({
    queries: cities.map((city) => ({
      // The trip page asks for the first or today's city under the same key.
      queryKey: ["weather_forecast", city],
      queryFn: () => fetchWeather(city),
      enabled,
      refetchOnWindowFocus: false,
    })),
  });
  return {
    weatherOf: (city) => answers[cities.findIndex((c) => sameCity(c, city))]?.data,
    failed: cities.filter((_, i) => answers[i].isError && !answers[i].data),
    retry: () => answers.forEach((a) => a.isError && void a.refetch()),
  };
}
