import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Empty, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import "./tools.css";

interface WeatherWidgetProps {
  location?: string;
  coords?: { lat: number; lon: number } | null;
}

interface WeatherData {
  current: {
    temperature: number;
    condition: string;
    humidity: number;
    windSpeed: number;
    wind_kph?: number;
    windDeg?: number;
    windDir?: string;
    icon?: string;
    isDay?: boolean;
    uv_index?: number;
    visibility?: number;
    pressure?: number;
    // Server sends these pre-formatted (e.g. "6:30 AM"), not Unix
    // timestamps — a `new Date(sunrise * 1000)` on the client silently
    // produced "Invalid Date" for every real (non-fallback) weather
    // response.
    sunrise?: string;
    sunset?: string;
  };
  forecast: Array<{
    day: string;
    high: number;
    low: number;
    condition: string;
    icon?: string;
  }>;
  hourly?: Array<{ hour: string; temp: number; condition: string; icon?: string }>;
  // The server (AiUtilitiesService.weather()) never actually sends a
  // `summary` field — only `recommendations`. The block that used to key
  // off `summary` was permanently dead, which meant the one context line
  // meant to accompany a fallback estimate (e.g. "Weather data unavailable
  // — shown estimate only") never rendered anywhere.
  recommendations?: string[];
  source?: "openweather" | "ai" | "fallback" | "fallback-route";
}

const CACHE_KEY = "weatherWidgetCacheV1";
const UNIT_KEY = "weatherUnit";
const TTL_MS = 10 * 60 * 1000;

function toF(c: number) {
  return Math.round((c * 9) / 5 + 32);
}

/** What to wear, in a sentence or two. */
function whatToWear(temp: number, condition: string, uv = 0): string {
  const cond = condition.toLowerCase();
  const tips: string[] = [];
  if (temp < 10) tips.push("Wear a warm coat and gloves.");
  else if (temp < 18) tips.push("Bring a light jacket or sweater.");
  else if (temp > 25) tips.push("Wear light, breathable clothes.");
  if (/rain|drizzle/.test(cond)) tips.push("Take an umbrella.");
  if (cond.includes("snow")) tips.push("Snow boots will help.");
  if (cond.includes("clear") && uv > 5) tips.push("Pack sunglasses and sunscreen.");
  if (/wind|storm/.test(cond)) tips.push("Take a windbreaker.");
  return tips.slice(0, 2).join(" ");
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function dayName(index: number): string {
  if (index === 0) return "Today";
  const d = new Date();
  d.setDate(d.getDate() + index);
  return WEEKDAYS[d.getDay()].slice(0, 3);
}

export function WeatherWidget({ location, coords = null }: WeatherWidgetProps) {
  const [unit, setUnit] = useState<"C" | "F">(() =>
    typeof localStorage !== "undefined" && localStorage.getItem(UNIT_KEY) === "F" ? "F" : "C",
  );
  const {
    data: weather,
    isLoading,
    error,
    refetch,
  } = useQuery<WeatherData>({
    queryKey: ["/api/v1/weather", location || "", coords ? `${coords.lat},${coords.lon}` : ""],
    enabled: !!location || !!coords,
    queryFn: async ({ queryKey }) => {
      const [, loc, coordStr] = queryKey as [string, string, string];
      const cacheKey = coordStr ? `coords:${coordStr}` : `loc:${String(loc).trim().toLowerCase()}`;
      try {
        const raw = localStorage.getItem(CACHE_KEY);
        const cache = raw
          ? (JSON.parse(raw) as Record<string, { ts: number; data: WeatherData }>)
          : {};
        const entry = cache[cacheKey];
        if (entry && Date.now() - entry.ts < TTL_MS) {
          return entry.data;
        }
      } catch {}
      try {
        const lang =
          typeof navigator !== "undefined" ? String(navigator.language || "en").slice(0, 2) : "en";
        const units = "metric";
        const url = coordStr
          ? `/api/v1/weather?lat=${encodeURIComponent(coordStr.split(",")[0])}&lon=${encodeURIComponent(coordStr.split(",")[1])}&units=${encodeURIComponent(units)}&lang=${encodeURIComponent(lang)}`
          : `/api/v1/weather?location=${encodeURIComponent(loc)}&units=${encodeURIComponent(units)}&lang=${encodeURIComponent(lang)}`;

        const res = await apiRequest("GET", url);
        // An error body used to be cached as if it were a forecast.
        if (!res.ok) throw new Error(`weather ${res.status}`);
        const data = await res.json();

        try {
          const raw = localStorage.getItem(CACHE_KEY);
          const cache = raw
            ? (JSON.parse(raw) as Record<string, { ts: number; data: WeatherData }>)
            : {};
          cache[cacheKey] = { ts: Date.now(), data };
          localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
        } catch {}
        return data;
      } catch (e) {
        // No made-up numbers: the error state below says it didn't load.
        throw e;
      }
    },
  });

  if (isLoading || (!location && !coords)) {
    return (
      <div data-testid="weather-widget-loading">
        <Still label="Checking the sky" />
      </div>
    );
  }

  if (error || !weather?.current) {
    return (
      <Empty
        testId="weather-widget-error"
        title="The forecast didn't load"
        action={
          <Button variant="outline" onClick={() => refetch()} data-testid="button-weather-retry">
            Try again
          </Button>
        }
      >
        We don't know the weather there right now. Check your connection and try again.
      </Empty>
    );
  }

  function toggleUnit() {
    const next = unit === "C" ? "F" : "C";
    setUnit(next);
    try {
      localStorage.setItem(UNIT_KEY, next);
    } catch {}
  }

  const { current, forecast = [] } = weather;
  const deg = (c: number) => `${unit === "C" ? Math.round(c) : toF(c)}°`;
  const low = Math.min(...forecast.map((d) => d.low));
  const span = Math.max(...forecast.map((d) => d.high)) - low || 1;
  const facts = [
    // windSpeed is m/s; wind_kph is already converted.
    [
      "Wind",
      current.windSpeed != null &&
        `${current.wind_kph ?? Math.round(current.windSpeed * 3.6)} km/h`,
    ],
    ["Humidity", current.humidity != null && `${current.humidity}%`],
    ["UV index", current.uv_index],
    ["Visibility", current.visibility != null && `${current.visibility} km`],
    ["Sunrise", current.sunrise],
    ["Sunset", current.sunset],
  ].filter(([, v]) => v !== undefined && v !== false && v !== "");
  const wear = whatToWear(current.temperature, current.condition, current.uv_index);

  return (
    <div className="grid gap-10" data-testid="weather-widget">
      <div>
        <div className="flex items-end justify-between gap-4">
          <p className="answer" data-testid="weather-temperature" aria-live="polite">
            {deg(current.temperature)}
          </p>
          <Button variant="outline" onClick={toggleUnit}>
            Show °{unit === "C" ? "F" : "C"}
          </Button>
        </div>
        <p className="mt-4 text-lg font-semibold" data-testid="weather-condition">
          {current.condition}
          {forecast[0] && `, ${deg(forecast[0].low)} to ${deg(forecast[0].high)} today`}
        </p>
        {wear && <p className="mt-1 max-w-[46ch]">{wear}</p>}
        {(weather.recommendations?.length ?? 0) > 0 && (
          <p className="mt-1 max-w-[46ch] text-muted-foreground" data-testid="weather-summary">
            {weather.recommendations!.join(" ")}
          </p>
        )}
        {(weather.source === "ai" || weather.source === "fallback") && (
          <p className="mt-3" data-testid="weather-estimated-badge">
            <span className="tag">Estimate</span> Typical for the season, not a live reading.
          </p>
        )}
      </div>

      {forecast.length > 0 && (
        <section>
          <h2>The next {forecast.length} days</h2>
          <ol className="rows week mt-3">
            {forecast.map((day, i) => (
              <li key={i} data-testid={`weather-forecast-${i}`}>
                <span className="font-semibold">{dayName(i)}</span>
                <b>{deg(day.low)}</b>
                <span className="week-bar" aria-hidden="true">
                  <i
                    style={{
                      left: `${((day.low - low) / span) * 100}%`,
                      right: `${100 - ((day.high - low) / span) * 100}%`,
                    }}
                  />
                </span>
                <b>{deg(day.high)}</b>
                <small>{day.condition}</small>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <h2>Right now</h2>
        <dl className="facts">
          {facts.map(([label, value]) => (
            <div key={String(label)}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
