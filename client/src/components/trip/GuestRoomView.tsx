import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Crew,
  Room,
  SpotTime,
  Stage,
  dayDate,
  fitLine,
  initial,
  sortByTime,
  tripDates,
} from "@/components/room/RoomParts";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import type { PresenceMember } from "@/hooks/usePresence";
import { apiRequestJson } from "@/lib/queryClient";
import { recallHost } from "@/lib/roomHost";
import { useAuthStore } from "@/store";
import type { Trip } from "@/types/api.types";

interface GuestRoomViewProps {
  trip: Trip;
  presenceMembers: PresenceMember[];
}

type Vote = 1 | -1 | 0;
const asVote = (v: unknown): Vote => (v === 1 || v === -1 ? v : 0);

/** Everyone else's votes from the server, plus whatever you've just tapped. */
export function countVotes(act: any, mine: Vote) {
  const serverMine = asVote(act.myVote);
  const signals: string[] | null = Array.isArray(act.vibeSignals) ? act.vibeSignals : null;
  const net = act.votes ?? 0;
  // Older trips only stored the net score; that can't be split into in/skip.
  const split = Boolean(signals?.length) || net === 0 || net === serverMine;
  const ups = signals?.length ? signals.filter((s) => s === "High Vibe").length : +(net > 0);
  const downs = signals?.length ? signals.length - ups : +(net < 0);
  return {
    split,
    net: net - serverMine + mine,
    othersIn: Math.max(0, ups - +(serverMine === 1)),
    othersSkip: Math.max(0, downs - +(serverMine === -1)),
  };
}

function Tally({ act, mine, me }: { act: any; mine: Vote; me: string }) {
  const { split, net, othersIn, othersSkip } = countVotes(act, mine);
  const testId = `vote-count-${act.id}`;
  if (!split) {
    return (
      <p className="tally">
        <span style={{ margin: 0 }} data-testid={testId}>
          {net > 0 ? `+${net}` : net} votes
        </span>
      </p>
    );
  }
  const going = othersIn + +(mine === 1);
  const skipping = othersSkip + +(mine === -1);
  const words = [going && `${going} in`, skipping && `${skipping} skipping`].filter(Boolean);
  return (
    <div className="tally">
      {mine === 1 && <b aria-hidden="true">{initial(me)}</b>}
      {Array.from({ length: Math.min(othersIn, 12) }, (_, i) => (
        <i key={`in${i}`} />
      ))}
      {Array.from({ length: Math.min(skipping, 8) }, (_, i) => (
        <i key={`skip${i}`} className="tally-skip" />
      ))}
      <span data-testid={testId} style={words.length ? undefined : { margin: 0 }}>
        {words.join(", ") || "No votes yet"}
      </span>
    </div>
  );
}

export function GuestRoomView({ trip, presenceMembers }: GuestRoomViewProps) {
  const days = Array.isArray(trip.itinerary) ? trip.itinerary : [];
  const tripId = String(trip.id || trip._id);
  const user = useAuthStore((s) => s.user);
  const me = user?.firstName || "You";
  const isOnline = useOnlineStatus();

  // ponytail: a tap here outranks the server's copy for the rest of the visit,
  // so voting from a second tab won't change this one until it reloads.
  const [tapped, setTapped] = useState<Record<string, Vote>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [moment, setMoment] = useState<{ id: string; n: number } | null>(null);
  const [announce, setAnnounce] = useState("");
  const wanted = useRef<Record<string, Vote>>({});
  const saved = useRef<Record<string, Vote>>({});
  const queue = useRef<Record<string, Promise<void>>>({});

  const voteOf = (act: any): Vote => tapped[act.id] ?? asVote(act.myVote);

  const cast = (act: any, dayIndex: number, value: 1 | -1) => {
    const id = String(act.id);
    const next: Vote = voteOf(act) === value ? 0 : value;
    const before = asVote(act.myVote);
    const title = act.title || act.placeName;
    wanted.current[id] = next;
    setTapped((t) => ({ ...t, [id]: next }));
    setFailed((f) => ({ ...f, [id]: false }));
    if (next === 1) setMoment((m) => ({ id, n: (m?.n ?? 0) + 1 }));
    else setMoment((m) => (m?.id === id ? null : m));
    setAnnounce(
      next === 1 ? `You're in for ${title}` : next === -1 ? `Skipping ${title}` : "Vote removed",
    );

    // Taps on one spot are sent in order, and only the latest one counts.
    queue.current[id] = (queue.current[id] ?? Promise.resolve()).then(async () => {
      if (wanted.current[id] !== next) return;
      try {
        await apiRequestJson<Trip>("POST", `/api/v1/trips/${tripId}/itinerary/vote`, {
          dayIndex,
          activityId: act.id,
          vote: next,
        });
        saved.current[id] = next;
      } catch {
        if (wanted.current[id] !== next) return;
        setTapped((t) => ({ ...t, [id]: saved.current[id] ?? before }));
        setFailed((f) => ({ ...f, [id]: true }));
        setMoment((m) => (m?.id === id ? null : m));
      }
    });
  };

  const plan = days.map((d, i) => ({
    index: d.dayIndex ?? i,
    label: d.day ?? (d.dayIndex ?? i) + 1,
    spots: sortByTime((d.activities || []) as any[]),
  }));
  const spots = plan.flatMap((d) => d.spots);
  const done = spots.filter((a) => voteOf(a) !== 0).length;
  // Red marks one thing on this screen: the next spot that needs your vote.
  const nextUp = spots.find((a) => voteOf(a) === 0)?.id;

  const [currentDay, setCurrentDay] = useState(plan[0]?.index);
  const dayCount = plan.length;
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(
      (entries) => {
        const hit = entries.find((e) => e.isIntersecting);
        if (hit) setCurrentDay(Number((hit.target as HTMLElement).dataset.day));
      },
      { rootMargin: "-25% 0px -70% 0px" },
    );
    document.querySelectorAll(".plan-day[data-day]").forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  }, [dayCount]);

  // The trip itself only carries member ids; this list has their names.
  const { data: members } = useQuery<any[]>({
    queryKey: ["trips", tripId, "collaborators"],
    queryFn: () => apiRequestJson("GET", `/api/v1/trips/${tripId}/collaborators`),
  });
  const idOf = (c: any) => String(c.userId?.id || c.userId?._id || c.userId || "");
  const others = (members ?? []).filter((c) => !c.isSelf && idOf(c) !== String(user?.id));
  const here = new Set(presenceMembers.map((m) => m.userId));
  const known = new Set([...(members ?? []).map(idOf), String(user?.id)]);
  // The owner isn't in that list. If they're here now presence names them,
  // otherwise use the name from the invite this device opened.
  const owner = members && presenceMembers.find((m) => !known.has(m.userId));
  const host = owner?.userName.split(/\s+/)[0] || recallHost(tripId);
  const people = [
    { name: me, here: isOnline },
    ...(host ? [{ name: host, here: Boolean(owner) }] : []),
    ...others.map((c) => ({
      name: String(c.userId?.firstName || "Guest"),
      here: here.has(idOf(c)),
    })),
  ];

  return (
    <Room data-testid="guest-room-view">
      <Stage destination={trip.destination} compact>
        <p className="stage-line">{tripDates(trip.days, trip.startDate, trip.endDate)}</p>
      </Stage>

      <main className="room-main">
        <div className="crew-wrap">
          <Crew people={people} />
        </div>

        {spots.length > 0 && (
          <div className="daybar">
            <nav aria-label="Days">
              <span aria-hidden="true">Day</span>
              {plan.map((d) => (
                <a
                  key={d.index}
                  href={`#day-${d.label}`}
                  aria-label={`Day ${d.label}`}
                  aria-current={currentDay === d.index ? "true" : undefined}
                >
                  {d.label}
                </a>
              ))}
            </nav>
            <p data-testid="vote-progress">
              {done === spots.length ? "All voted" : `${done} of ${spots.length} voted`}
            </p>
          </div>
        )}
        {!isOnline && (
          <p className="room-offline" role="status">
            You're offline. You can read the plan; voting is back when you are.
          </p>
        )}

        <section className="plan" aria-label="Spots to vote on">
          {spots.length === 0 && (
            <div className="plan-done" style={{ border: 0 }}>
              <strong>Nothing to vote on yet</strong>
              Spots show up here as soon as they're added.
            </div>
          )}
          {spots.length > 0 &&
            plan.map((d) => (
              <div className="plan-day" id={`day-${d.label}`} data-day={d.index} key={d.index}>
                <header>
                  <h2>Day {d.label}</h2>
                  <p className="plan-date">{dayDate(trip.startDate, d.index)}</p>
                </header>
                {d.spots.length === 0 && <p className="plan-empty">Nothing planned yet.</p>}
                <ol>
                  {d.spots.map((act, k) => {
                    const id = String(act.id ?? k);
                    const mine = voteOf(act);
                    const title = act.title || act.placeName;
                    const cheer = `${me === "You" ? "You're" : `${me}'s`} in`;
                    return (
                      <li
                        key={id}
                        className={`spot${mine === -1 ? " spot-skipped" : ""}`}
                        data-testid={`ticket-${id}`}
                      >
                        <SpotTime time={act.time} />
                        <div>
                          <h3>{title}</h3>
                          {act.title && act.placeName && (
                            <p className="spot-place">{act.placeName}</p>
                          )}
                          <Tally act={act} mine={mine} me={me} />
                        </div>
                        <div className="spot-actions" role="group" aria-label={`Vote on ${title}`}>
                          <button
                            type="button"
                            className={`btn${act.id === nextUp ? " btn-main" : ""}`}
                            aria-pressed={mine === 1}
                            disabled={!isOnline || !act.id}
                            onClick={() => cast(act, d.index, 1)}
                            data-testid={`vote-in-${id}`}
                          >
                            I'm in
                          </button>
                          <button
                            type="button"
                            className="btn"
                            aria-pressed={mine === -1}
                            disabled={!isOnline || !act.id}
                            onClick={() => cast(act, d.index, -1)}
                            data-testid={`vote-skip-${id}`}
                          >
                            Skip
                          </button>
                        </div>
                        {failed[id] && (
                          <p className="room-error" role="alert">
                            That vote didn't save. Tap to try again.
                          </p>
                        )}
                        {moment?.id === id && (
                          <div
                            className="im-in"
                            key={moment.n}
                            aria-hidden="true"
                            onAnimationEnd={(e) => {
                              if (e.target === e.currentTarget) setMoment(null);
                            }}
                          >
                            <span
                              style={
                                {
                                  "--fit": `${fitLine(cheer).size}cqi`,
                                  "--stretch": fitLine(cheer).stretch,
                                } as CSSProperties
                              }
                            >
                              {cheer}
                            </span>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          {spots.length > 0 && done === spots.length && (
            <div className="plan-done" data-testid="all-voted">
              <strong>That's every spot</strong>
              Counts keep updating as your friends vote. Change yours any time.
            </div>
          )}
        </section>
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
      </main>
    </Room>
  );
}
