import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Empty, PageHead, Still } from "@/components/page/PageParts";
import {
  Crew,
  Room,
  SpotTime,
  Stage,
  dayDate,
  sortByTime,
  tripDates,
} from "@/components/room/RoomParts";
import { TripCard } from "@/components/dashboard/TripCard";
import { useCrew } from "@/hooks/useCrew";
import { useToast } from "@/hooks/use-toast";
import { getCurrencySymbol } from "@/lib/currency";
import { splitByCurrency } from "@/lib/expenseTotals";
import { useTripPhoto } from "@/lib/tripPhoto";
import { logError } from "@/lib/logger";
import { apiRequest } from "@/lib/queryClient";
import { useAgentStore, useAuthStore, useTripStore } from "@/store";
import type { Trip } from "@/types/api.types";

// What a first-time visitor can do here, before there's a trip to show.
const FIRST_STEPS = [
  {
    title: "Start with a plan",
    body: "Give a place and rough dates. You get a day-by-day draft you can change.",
    href: "/app/planner",
  },
  {
    title: "Pack for the weather",
    body: "A list that knows where you're going, with the forecast beside it.",
    href: "/app/packing",
  },
  {
    title: "Find your way",
    body: "Look places up on the map and drop pins on the ones you like.",
    href: "/app/maps",
  },
  {
    title: "Keep a journal",
    body: "Photos and notes from each day, with a recap at the end.",
    href: "/app/journal",
  },
  {
    title: "Know who to call",
    body: "Emergency numbers and nearby hospitals wherever you are.",
    href: "/app/emergency",
  },
];

function toDate(d?: string | Date | null): Date | null {
  if (!d) return null;
  const parsed = new Date(d);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function midnight(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
}

const daysBetween = (a: Date, b: Date) =>
  Math.round((midnight(b).getTime() - midnight(a).getTime()) / 86_400_000);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Where the trip stands, in a few words. */
function countdown(trip: Trip): string {
  const start = toDate(trip.startDate);
  const end = toDate(trip.endDate);
  const today = midnight(new Date());
  if (!start) return "";
  if (today < midnight(start)) return `${plural(daysBetween(today, start), "day")} to go`;
  if (end && today > midnight(end)) return `Ended ${plural(daysBetween(end, today), "day")} ago`;
  const n = daysBetween(start, today) + 1;
  return `Day ${n}${trip.days ? ` of ${trip.days}` : ""}, happening now`;
}

function TripCrew({ trip }: { trip: Trip }) {
  const user = useAuthStore((s) => s.user);
  const people = useCrew(String(trip.id || trip._id), {
    id: user?.id,
    name: user?.firstName || "You",
    isOwner: String((trip as any).userId) === String(user?.id),
  });
  return <Crew people={people} />;
}

function TripWeather({ location }: { location: string }) {
  const { data, isLoading, isError } = useQuery<{
    current?: { temperature?: number; condition?: string; humidity?: number; windSpeed?: number };
  }>({
    queryKey: ["/api/v1/weather", location, "metric"],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/v1/weather?location=${encodeURIComponent(location)}&units=metric&lang=en`,
      );
      if (!res.ok) throw new Error(`weather ${res.status}`);
      return res.json();
    },
    staleTime: 30 * 60 * 1000,
  });
  const c = data?.current;
  const known = !isError && typeof c?.temperature === "number";
  return (
    <section>
      <div className="side-head">
        <h2>{known ? `${Math.round(c!.temperature!)}° there now` : "Weather"}</h2>
        <Link href="/app/weather" className="link">
          Forecast
        </Link>
      </div>
      <p className="mt-1 text-muted-foreground first-letter:uppercase">
        {isLoading
          ? "Checking the weather"
          : !known
            ? "No weather for this place right now."
            : [
                c!.condition,
                typeof c!.humidity === "number" && `humidity ${c!.humidity}%`,
                typeof c!.windSpeed === "number" && `wind ${Math.round(c!.windSpeed)} km/h`,
              ]
                .filter(Boolean)
                .join(", ")}
      </p>
    </section>
  );
}

function Money({ trip }: { trip: Trip }) {
  const total = trip.totalBudget || trip.budget || 0;
  if (!total) return null;
  // Only expenses in the trip's currency count (see splitByCurrency).
  const spent = splitByCurrency(trip.expenses as any, trip.currency).inTripCurrency;
  const left = total - spent;
  const money = (n: number) =>
    `${getCurrencySymbol(trip.currency)}${Math.abs(n).toLocaleString("en-IN")}`;
  return (
    <section>
      <div className="side-head">
        <h2>
          {money(left)} {left < 0 ? "over" : "left"}
        </h2>
        <Link href={`/app/trips/${trip.id}?tab=budget`} className="link">
          Budget
        </Link>
      </div>
      <div className="meter my-3" aria-hidden="true">
        <span style={{ width: `${Math.min(100, Math.max(0, (spent / total) * 100))}%` }} />
      </div>
      <p className="text-muted-foreground">
        {money(spent)} spent of {money(total)}
      </p>
    </section>
  );
}

export default function Home() {
  const { user } = useAuthStore();
  const { trips, fetchTrips, isLoading, error } = useTripStore();
  const toggleChat = useAgentStore((s) => s.toggleChat);
  const isChatOpen = useAgentStore((s) => s.isChatOpen);
  const setContext = useAgentStore((s) => s.setContext);
  const sendMessage = useAgentStore((s) => s.sendMessage);
  const [, navigate] = useLocation();
  const { toast } = useToast();

  useEffect(() => {
    fetchTrips();
  }, [fetchTrips]);

  useEffect(() => {
    if (!error) return;
    toast({ title: "Your trips didn't load", description: error, variant: "destructive" });
    try {
      logError("home_trips_error", { message: error });
    } catch {}
  }, [error, toast]);

  const trip = useMemo<Trip | null>(() => {
    if (!trips?.length) return null;
    const upcoming = trips
      .filter((t) => t.status === "planning" && toDate(t.startDate))
      .sort((a, b) => toDate(a.startDate)!.getTime() - toDate(b.startDate)!.getTime());
    return trips.find((t) => t.status === "active") ?? upcoming[0] ?? trips[0];
  }, [trips]);
  const image = useTripPhoto(trip?.destination, trip ?? undefined);

  // Today's day when you're on the trip, otherwise the first one.
  const dayAt = useMemo(() => {
    const today = midnight(new Date()).getTime();
    const i = (trip?.itinerary ?? []).findIndex((d) => {
      const date = toDate(d.date);
      return date && midnight(date).getTime() === today;
    });
    return Math.max(0, i);
  }, [trip]);

  const title = user?.firstName ? `${user.firstName}'s trips` : "Your trips";

  if (!trip) {
    return (
      <div className="page">
        <div className="split">
          <PageHead title={title} />
          <div>
            {isLoading ? (
              <Still label="Loading your trips" />
            ) : error ? (
              <Empty
                title="Your trips didn't load"
                action={<Button onClick={() => fetchTrips()}>Try again</Button>}
              >
                They're safe. Check your connection and try again.
              </Empty>
            ) : (
              <>
                <Empty
                  title="Where to first?"
                  action={
                    <Button size="lg" onClick={() => navigate("/app/planner")}>
                      Plan your first trip
                    </Button>
                  }
                >
                  Pick a place, then send your friends one link so everyone can vote on the plan.
                </Empty>
                <ul className="rows border-t border-border">
                  {FIRST_STEPS.map((s) => (
                    <li key={s.href}>
                      <Link href={s.href} className="block py-4 hover:underline">
                        <h3>{s.title}</h3>
                        <p className="text-muted-foreground">{s.body}</p>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const day = trip.itinerary?.[dayAt];
  const dayIndex = (day as { dayIndex?: number } | undefined)?.dayIndex ?? dayAt;
  const spots = sortByTime((day?.activities ?? []) as any[]);
  const others = trips.filter((t) => t.id !== trip.id).slice(0, 5);
  const when = countdown(trip);

  return (
    <Room>
      <Stage destination={trip.destination} top={null} heading="h2" image={image}>
        <p className="stage-line">
          {when || "No dates yet"}
          <span>{tripDates(trip.days, trip.startDate, trip.endDate)}</span>
        </p>
        <div className="stage-actions">
          <Link href={`/app/trips/${trip.id}`} className="btn btn-main">
            Open trip
          </Link>
          {!trip.startDate && (
            <Link href={`/app/trips/${trip.id}?edit=1`} className="btn">
              Set dates
            </Link>
          )}
        </div>
      </Stage>

      <div className="room-main side">
        <div className="side-head">
          <h1 className="side-title">{title}</h1>
          <Link href="/app/planner" className="btn">
            New trip
          </Link>
        </div>

        <div className="mt-6">
          <TripCrew trip={trip} />
        </div>

        <section>
          <div className="side-head">
            <h2>Day {day?.day ?? dayIndex + 1}</h2>
            <p className="plan-date">{dayDate(trip.startDate, dayIndex)}</p>
          </div>
          {spots.length === 0 ? (
            <p className="py-3 text-muted-foreground">
              Nothing planned yet. Open the trip to add the first stop.
            </p>
          ) : (
            <ol className="rows mt-2">
              {spots.slice(0, 5).map((a, i) => (
                <li key={a.id ?? i} className="spot-line">
                  <SpotTime time={a.time} />
                  <div className="min-w-0">
                    <h3>{a.title || a.placeName || "Stop"}</h3>
                    {a.title && a.placeName && a.placeName !== a.title && (
                      <p className="spot-place">{a.placeName}</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <Link href={`/app/trips/${trip.id}?tab=itinerary`} className="btn mt-3">
            {spots.length > 5 ? `See all ${spots.length} stops` : "See the whole plan"}
          </Link>
        </section>

        <Money trip={trip} />
        <TripWeather location={trip.destination} />

        <section>
          <h2>Before you go</h2>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link href="/app/packing" className="btn">
              Packing list
            </Link>
            <Link href="/app/maps" className="btn">
              Maps
            </Link>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setContext({ currentTripId: trip.id, currentPage: "dashboard" });
                if (!isChatOpen) toggleChat();
                void sendMessage(
                  `Give me a quick briefing on my trip to ${trip.destination}` +
                    `${when ? ` (${when.toLowerCase()})` : ""}: what should I be doing right now, ` +
                    `anything time-sensitive, and how my budget and packing are looking.`,
                );
              }}
            >
              Ask Atlas for a briefing
            </button>
          </div>
        </section>

        {others.length > 0 && (
          <section>
            <div className="side-head">
              <h2>Other trips</h2>
              <Link href="/app/trips" className="link">
                All {trips.length}
              </Link>
            </div>
            <div className="rows mt-2">
              {others.map((t) => (
                <TripCard key={t.id} trip={t as any} brief />
              ))}
            </div>
          </section>
        )}
      </div>
    </Room>
  );
}
