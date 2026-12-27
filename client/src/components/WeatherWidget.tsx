import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Empty, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { fetchWeather, keptSince, type Weather } from "@/lib/weather";
import "./tools.css";

interface WeatherWidgetProps {
  location?: string;
  coords?: { lat: number; lon: number } | null;
}

const UNIT_KEY = "weatherUnit";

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
/** `date` is a day at the place itself; `first` is its today. */
function dayName(date: string, first: boolean): string {
  if (first) return "Today";
  return WEEKDAYS[new Date(date).getUTCDay()].slice(0, 3);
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
  } = useQuery<Weather>({
    queryKey: ["/api/v1/weather", location || "", coords ? `${coords.lat},${coords.lon}` : ""],
    enabled: !!location || !!coords,
    // No made-up numbers: when it throws, the error state below says it didn't load.
    queryFn: () => fetchWeather(coords ?? location!),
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
  const kept = keptSince(weather);
  const deg = (c: number) => `${unit === "C" ? Math.round(c) : toF(c)}°`;
  const low = Math.min(...forecast.map((d) => d.low));
  const span = Math.max(...forecast.map((d) => d.high)) - low || 1;
  const facts = [
    // windSpeed is m/s.
    ["Wind", current.windSpeed != null && `${Math.round(current.windSpeed * 3.6)} km/h`],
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
        {kept && (
          <div className="mt-3" role="status" data-testid="weather-kept">
            <p>
              No weather service is answering right now. This is the last forecast we got, from{" "}
              {kept}.
            </p>
            <Button
              variant="outline"
              className="mt-3"
              onClick={() => refetch()}
              data-testid="button-weather-retry"
            >
              Try again
            </Button>
          </div>
        )}
      </div>

      {forecast.length > 0 && (
        <section>
          <h2>The next {forecast.length} days</h2>
          <ol className="rows week mt-3">
            {forecast.map((day, i) => (
              <li key={i} data-testid={`weather-forecast-${i}`}>
                <span className="font-semibold">{dayName(day.date, i === 0)}</span>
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
        <h2>{kept ? `At ${kept}` : "Right now"}</h2>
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
