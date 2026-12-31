import { Failed } from "@/components/page/PageParts";
import { sortByTime } from "@/components/room/RoomParts";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { COUNTRY_SOS, emergencySource } from "@shared/emergencyNumbers";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cityNames, cityToday, hasCities, placeOn, routeLine, short } from "@shared/places";
import { useCityWeather } from "@/hooks/useCityWeather";
import { useCountriesOf } from "@/hooks/useCountryOf";
import { CURRENCY, weatherSource } from "@/hooks/usePlaceFacts";
import { rateText } from "@/lib/currency";
import { haversineMeters } from "@/lib/geo";
import { guessHomeCurrency } from "@/lib/homeCurrency";
import { apiRequestJson } from "@/lib/queryClient";
import { keptSince } from "@/lib/weather";
import type { Trip } from "@/types/api.types";

const PHRASES = ["How much is this?", "Where is the bus stop?", "I need a doctor"];

/** The forecast for the days of the trip it reaches, or none. Each day reads its own city's. */
export function tripForecast(trip: Trip, weather: any, weatherOf?: (city: string) => any) {
  if (weatherOf && hasCities(trip) && trip.startDate) {
    const start = Date.parse(String(trip.startDate).slice(0, 10));
    return Array.from({ length: trip.days }, (_, i) => {
      const { name } = placeOn(trip, i);
      const there = weatherOf(name);
      const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
      const day = weatherSource(there) && (there.forecast ?? []).find((d: any) => d.date === date);
      return day ? { ...day, city: short(name) } : null;
    }).filter(Boolean);
  }
  if (!weatherSource(weather) || !trip.startDate) return [];
  const start = String(trip.startDate).slice(0, 10);
  const last = new Date(start);
  last.setUTCDate(last.getUTCDate() + Math.max(1, trip.days || 1) - 1);
  const end = trip.endDate ? String(trip.endDate).slice(0, 10) : last.toISOString().slice(0, 10);
  return ((weather.forecast ?? []) as any[]).filter(
    (d) => d.date && d.date >= start && d.date <= end,
  );
}

const FAR_KM = 25;

/** Where each day's stops are, and how far that is from the day before. Straight from the plan. */
export function areasByDay(trip: Trip) {
  let last: { day: number; lat: number; lon: number } | null = null;
  return (trip.itinerary || []).flatMap((d, i) => {
    const stops = sortByTime((d.activities || []) as any[]);
    if (!stops.length) return [];
    const day = i + 1;
    // Some stops carry their own title as the place, which isn't an area.
    const names = stops
      .filter((s) => (s.location || s.placeName) !== s.title)
      .map((s) => String(s.location || s.placeName || "").trim())
      .filter(Boolean);
    const mapped = stops.filter(
      (s) => Number.isFinite(s.lat) && Number.isFinite(s.lon) && (s.lat || s.lon),
    );
    let far: { km: number; from: number } | null = null;
    if (mapped.length) {
      const mean = (k: "lat" | "lon") => mapped.reduce((sum, s) => sum + s[k], 0) / mapped.length;
      const here = { day, lat: mean("lat"), lon: mean("lon") };
      const km = last ? haversineMeters(last, here) / 1000 : 0;
      if (last && km >= FAR_KM) far = { km: Math.round(km / 5) * 5, from: last.day };
      last = here;
    }
    return [{ day, areas: [...new Set(names)], far, mapped: mapped.length > 0 }];
  });
}

function Item({
  title,
  source,
  children,
}: {
  title: string;
  source: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="ready-item">
      <h3>{title}</h3>
      {children}
      <p className="ready-source">Source: {source}</p>
    </li>
  );
}

/** What a country's money is worth in yours. */
function MoneyOf({ code, country, open }: { code: string; country: string; open: boolean }) {
  const home = guessHomeCurrency();
  const money = CURRENCY[code];
  const {
    data: rate,
    isLoading: rating,
    isError: rateFailed,
    refetch: loadRate,
  } = useQuery<{ rate: number }>({
    queryKey: ["/api/v1/currency", "before-you-go", money, home],
    queryFn: () => apiRequestJson("GET", `/api/v1/currency?from=${money}&to=${home}`),
    enabled: open && Boolean(money) && money !== home,
    retry: false,
  });
  return (
    <>
      <p data-testid="ready-money">
        {!money
          ? `We don't have an exchange rate for ${country}.`
          : money === home
            ? `${country} uses ${money}, same as you. Nothing to exchange.`
            : rate?.rate
              ? `${rateText(rate.rate, money, home)}.`
              : rating
                ? "Getting the rate"
                : `${country} uses ${money}.`}
      </p>
      {rateFailed && !rate && <Failed what="Today's rate" onRetry={loadRate} />}
    </>
  );
}

function NumbersOf({ code, country }: { code: string; country: string }) {
  const sos = COUNTRY_SOS[code];
  if (!sos)
    return (
      <p data-testid="ready-emergency">
        We don't have numbers for {country}. Look them up before you leave.
      </p>
    );
  return (
    <dl className="ready-numbers" data-testid="ready-emergency">
      {[
        ["Emergency", sos.common],
        ["Police", sos.police],
        ["Ambulance", sos.medical],
        ["Fire", sos.fire],
      ].map(([who, number]) => (
        <div key={who}>
          <dt>{who}</dt>
          <dd>
            <a href={`tel:${number}`}>{number}</a>
          </dd>
        </div>
      ))}
    </dl>
  );
}

interface BeforeYouGoProps {
  trip: Trip;
  /** The trip page's weather answer. Only a live reading is shown. */
  weather?: any;
  /** It didn't load, which isn't the same as no reading. */
  weatherFailed?: boolean;
  onRetryWeather?: () => unknown;
  onShowHotels: () => void;
}

/** One row under the hero; the whole list opens over the page. */
export function BeforeYouGo({
  trip,
  weather,
  weatherFailed,
  onRetryWeather,
  onShowHotels,
}: BeforeYouGoProps) {
  const [open, setOpen] = useState(false);
  const several = hasCities(trip);
  const looked = useCountriesOf(cityNames(trip), open);
  const finding = looked.some((c) => c.isFetching);
  const unknown = looked.filter((c) => !c.code);
  // One entry for each country, in the order you reach them.
  const countries = looked.filter(
    (c, i) => c.code && looked.findIndex((d) => d.code === c.code) === i,
  );
  const { code = "", country = "" } = countries[0] ?? {};
  const byCity = useCityWeather(trip, open && several);

  const measured = weatherSource(weather);
  const live = measured ? weather.current : null;
  const kept = keptSince(weather);
  const ahead = tripForecast(trip, weather, several ? byCity.weatherOf : undefined);
  const days = areasByDay(trip);
  const looking = finding ? "Looking up the country" : code ? "" : "Waiting on the country.";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="ready-row no-print" data-testid="before-you-go">
          <strong>Before you go</strong>
          <span>Money, phrases, weather</span>
          <ChevronRight aria-hidden size={20} />
        </button>
      </DialogTrigger>
      <DialogContent data-testid="before-you-go-list">
        <DialogHeader>
          <DialogTitle>Before you go</DialogTitle>
          <DialogDescription>
            {routeLine(trip) || trip.destination}
            {several
              ? countries.length > 0 && ` (${countries.map((c) => c.country).join(", ")})`
              : country && !trip.destination.includes(country) && `, ${country}`}
          </DialogDescription>
        </DialogHeader>
        {!finding && unknown.length > 0 && (
          <div role="status" data-testid="ready-lookup-failed">
            <p className="mb-3">
              {code
                ? `We couldn't look up which country ${unknown.map((c) => short(c.place)).join(" and ")} is in, so its money and emergency numbers are missing.`
                : "We couldn't look up the country just now, so money and emergency numbers are missing."}
            </p>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => unknown.forEach((c) => void c.refetch())}
            >
              Try again
            </button>
          </div>
        )}
        <ul>
          <Item title="Money" source="Frankfurter, from central bank rates">
            {looking ? (
              <p data-testid="ready-money">{looking}</p>
            ) : (
              countries.map((c) => (
                <div key={c.code}>
                  {countries.length > 1 && <h4>{c.country}</h4>}
                  <MoneyOf code={c.code} country={c.country} open={open} />
                </div>
              ))
            )}
            <Link href="/app/currency" className="link">
              Convert a price
            </Link>
          </Item>

          <Item
            title="Phrases"
            source="TripMate's translator. Check anything important with a local."
          >
            <p>Pick one, then choose the language.</p>
            <div className="ready-links">
              {PHRASES.map((text) => (
                <Link
                  key={text}
                  href={`/app/translate?text=${encodeURIComponent(text)}`}
                  className="btn btn-sm"
                >
                  {text}
                </Link>
              ))}
            </div>
          </Item>

          <Item
            title="Emergency numbers"
            source={[...(countries.length ? countries : [{ code: "" }])].map((c, i, all) => {
              const { url, name } = emergencySource(c.code);
              if (all.findIndex((d) => emergencySource(d.code).url === url) !== i) return null;
              return (
                <span key={url}>
                  {i > 0 && ", "}
                  <a href={url} target="_blank" rel="noreferrer" className="link">
                    {name}
                  </a>
                </span>
              );
            })}
          >
            {looking ? (
              <p data-testid="ready-emergency">{looking}</p>
            ) : (
              countries.map((c) => (
                <div key={c.code}>
                  {countries.length > 1 && <h4>{c.country}</h4>}
                  <NumbersOf code={c.code} country={c.country} />
                </div>
              ))
            )}
            <Link href="/app/emergency" className="link">
              Find hospitals and police
            </Link>
          </Item>

          <Item title="Weather" source={measured || "OpenWeather or Open-Meteo"}>
            {several && byCity.failed.length > 0 && (
              <Failed
                what={`The weather for ${byCity.failed.map(short).join(" and ")}`}
                onRetry={byCity.retry}
                testId="ready-city-weather-failed"
              />
            )}
            {!several && weatherFailed && onRetryWeather ? (
              <Failed what="The weather" onRetry={onRetryWeather} testId="ready-weather-failed" />
            ) : ahead.length > 0 ? (
              <>
                <ul className="ready-days ready-dates" data-testid="ready-weather">
                  {ahead.map((d) => (
                    <li key={d.date}>
                      <strong>
                        {new Date(d.date).toLocaleDateString("en-IN", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          timeZone: "UTC",
                        })}
                      </strong>
                      <span>
                        {d.city && `${d.city}: `}
                        {Math.round(d.low)} to {Math.round(d.high)}°C,{" "}
                        {String(d.condition).toLowerCase()}
                      </span>
                    </li>
                  ))}
                </ul>
                <p>
                  {ahead.length < (trip.days || 1)
                    ? "The forecast doesn't reach the rest of your trip yet."
                    : "Forecasts change. Check again just before you leave."}
                  {kept && ` This one is from ${kept}.`}
                </p>
              </>
            ) : (
              <p data-testid="ready-weather">
                {live
                  ? `${Math.round(live.temperature)}°C, ${String(live.condition).toLowerCase()} ${several ? `in ${short(cityToday(trip))}` : "there"} ${kept ? `at ${kept}` : "today"}. ` +
                    (kept ? "" : "That's today's weather, not a forecast for your trip.")
                  : "No live reading right now."}{" "}
                Check again a few days before you leave.
              </p>
            )}
            <Link href="/app/weather" className="link">
              See the forecast
            </Link>
          </Item>

          <Item
            title="Areas to stay"
            source={
              days.length
                ? "your plan, and Google Places for hotels. Distances are straight lines between the middle of each day's stops."
                : "Google Places"
            }
          >
            {days.length > 0 ? (
              <ul className="ready-days" data-testid="ready-areas">
                {days.map(({ day, areas, far }) => (
                  <li key={day}>
                    <strong>Day {day}</strong>
                    <span>
                      {areas.join(", ") || "No area named in the plan."}
                      {far && (
                        <em>
                          About {far.km} km from day {far.from}. Consider sleeping nearer.
                        </em>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Add stops to your plan and their areas show up here.</p>
            )}
            {days.some((d) => !d.mapped) && (
              <p>Some days aren't on the map yet, so we can't tell how far apart they are.</p>
            )}
            <button
              type="button"
              className="link"
              onClick={() => {
                setOpen(false);
                onShowHotels();
              }}
              data-testid="ready-hotels"
            >
              Look for hotels
            </button>
          </Item>

          <Item title="Without signal" source="how TripMate saves trips">
            <p>
              This phone keeps the plan for 7 days after you last open it online. Voting and edits
              need a connection.
            </p>
          </Item>
        </ul>
      </DialogContent>
    </Dialog>
  );
}
