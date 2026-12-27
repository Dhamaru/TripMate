import { useEffect, useRef, useState } from "react";
import { LogoSmall } from "@/components/TripMateLogo";
import { toast } from "@/hooks/use-toast";
import { formatMoney } from "@/lib/currency";
import type { Trip } from "@/types/api.types";
import { crewNames, tripDates } from "./RoomParts";

interface Person {
  id?: string;
  name: string;
  out?: boolean;
}

/** The place, the dates and how full the plan is. No names, prices or invite link. */
export function groupMessage(trip: Trip, stops: number) {
  const place = trip.destination.split(",")[0].trim();
  return `Our trip to ${place} is on: ${tripDates(trip.days, trip.startDate, trip.endDate)}. ${stops} ${stops === 1 ? "stop" : "stops"} made the plan. If you're on the trip, it's here:`;
}

/** Four panels of the map, folding shut one after another over the finished card. */
function FoldingMap({ onEnd }: { onEnd: () => void }) {
  return (
    <div className="fold" aria-hidden="true" data-testid="folding-map">
      {[0, 1, 2, 3].map((i) => (
        <svg
          key={i}
          viewBox={`${i * 100} 0 100 220`}
          preserveAspectRatio="none"
          onAnimationEnd={i === 0 ? onEnd : undefined}
        >
          <rect x={i * 100} width="100" height="220" fill={i % 2 ? "#c9bfb1" : "#f6efe4"} />
          <g fill="none" stroke="#5b534b" strokeOpacity="0.4" strokeWidth="1.5">
            <path d="M0 40C70 10 130 70 210 45S330 10 400 50" />
            <path d="M0 62C70 34 130 92 210 68S330 34 400 74" />
            <path d="M0 200C90 150 180 214 260 176S350 160 400 172" />
          </g>
          <path
            d="M0 150C60 118 110 160 180 138S300 96 400 128"
            fill="none"
            stroke="#8fb3b8"
            strokeWidth="13"
          />
          <path
            d="M38 176C90 120 130 100 176 112S262 150 306 78"
            fill="none"
            stroke="#cf1d17"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray="0.1 11"
          />
          <path fill="#cf1d17" d="M306 80c-10-19-23-29-23-46a23 23 0 1 1 46 0c0 17-13 27-23 46z" />
          <circle cx="306" cy="34" r="9" fill="#f6efe4" />
        </svg>
      ))}
    </div>
  );
}

/** Plays the first time this result is on screen on this device, never with reduced motion. */
function useFirstLook(tripId: string, round = "") {
  const key = `trip-on:${tripId}`;
  const card = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!card.current || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    try {
      if (localStorage.getItem(key) === round) return;
    } catch {
      return; // Without storage it would play every time.
    }
    const seen = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        seen.disconnect();
        localStorage.setItem(key, round);
        setPlaying(true);
      },
      { threshold: 0.4 },
    );
    seen.observe(card.current);
    return () => seen.disconnect();
  }, [key, round]);
  return { card, playing, done: () => setPlaying(false) };
}

/** Everything is settled: what's happening, who's coming, and about what it costs. */
export function TripOn({ trip, people }: { trip: Trip; people: Person[] }) {
  const id = String(trip.id || trip._id);
  const { card, playing, done } = useFirstLook(id, trip.voting?.closedAt);
  const [place, ...region] = trip.destination.split(",").map((s) => s.trim());
  const coming = people.filter((p) => !p.out);
  const names = crewNames(coming);
  const stops = trip.itinerary.reduce((n, d) => n + (d.activities?.length ?? 0), 0);
  const each = trip.voting?.each;

  const send = async () => {
    const text = groupMessage(trip, stops);
    const url = `${window.location.origin}/app/trips/${id}`;
    try {
      if (navigator.share) return await navigator.share({ text, url });
      await navigator.clipboard.writeText(`${text} ${url}`);
      toast({ title: "Copied", description: "Paste it in your group chat." });
    } catch (e: any) {
      if (e?.name === "AbortError") return; // They closed the share sheet.
      toast({ title: "That didn't send", description: "Try again.", variant: "destructive" });
    }
  };

  return (
    <section className="trip-on" aria-labelledby="trip-on" data-testid="trip-on">
      <div className="postcard" ref={card}>
        <div className="postcard-words">
          <h2 id="trip-on">Trip is on</h2>
          <p className="postcard-place">{place}</p>
          <p>
            {[region.join(", "), tripDates(trip.days, trip.startDate, trip.endDate)]
              .filter(Boolean)
              .join(". ")}
          </p>
        </div>
        <div className="postcard-to">
          <span className="postcard-stamp" aria-hidden="true">
            <LogoSmall />
          </span>
          <h3>{coming.length} coming</h3>
          <ul data-testid="whos-coming">
            {names.slice(0, names.length > 5 ? 4 : 5).map((name, i) => (
              <li key={coming[i].id ?? i}>{name}</li>
            ))}
            {names.length > 5 && <li>and {names.length - 4} more</li>}
          </ul>
        </div>
        {playing && <FoldingMap onEnd={done} />}
      </div>
      <dl className="trip-on-facts">
        <div>
          <dt>Final plan</dt>
          <dd>
            {stops} {stops === 1 ? "stop" : "stops"}, {trip.itinerary.length}{" "}
            {trip.itinerary.length === 1 ? "day" : "days"}
          </dd>
        </div>
        <div data-testid="cost-each">
          <dt>Estimated cost each</dt>
          <dd>{each ? `About ${formatMoney(each.amount, each.currency)}` : "Not priced yet"}</dd>
          {each && (
            <p>
              For a group of {each.people}. {each.note && `${each.note}.`}
            </p>
          )}
        </div>
      </dl>
      <button
        type="button"
        className="btn btn-main no-print"
        onClick={() => void send()}
        data-testid="button-send-group"
      >
        Send to the group
      </button>
    </section>
  );
}
