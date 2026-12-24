import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft } from "lucide-react";
import { DayStrip, TripBrief, VotePrompt, topThree } from "@/components/room/Overview";
import { ScrollHero, useScrolledPast } from "@/components/room/ScrollHero";
import {
  Crew,
  Score,
  SpotTime,
  dayDate,
  fitLine,
  sortByTime,
  tripDates,
} from "@/components/room/RoomParts";
import { Link } from "wouter";
import { AtlasTriggerButton } from "@/components/agent/AtlasTriggerButton";
import { useCrew } from "@/hooks/useCrew";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import type { PresenceMember } from "@/hooks/usePresence";
import { apiRequestJson } from "@/lib/queryClient";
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

/** Net score for a spot, and the words behind it when the trip stored them. */
function tally(act: any, mine: Vote) {
  const { split, net, othersIn, othersSkip } = countVotes(act, mine);
  const going = othersIn + +(mine === 1);
  const skipping = othersSkip + +(mine === -1);
  const words = [going && `${going} in`, skipping && `${skipping} skipping`].filter(Boolean);
  return { net, voted: !split || words.length > 0, words: split ? words.join(", ") : "" };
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
  const left = spots.length - done;
  const top = topThree(
    plan.flatMap((d) =>
      d.spots.map((a) => ({
        id: String(a.id),
        title: a.title || a.placeName,
        day: d.label,
        score: tally(a, voteOf(a)).net,
      })),
    ),
  );

  const status = useRef<HTMLElement>(null);
  const statusGone = useScrolledPast(status);
  const jump = () => {
    const next = spots.find((a) => a.id && voteOf(a) === 0);
    const row = next && document.getElementById(`spot-${next.id}`);
    row?.scrollIntoView({ block: "center" });
    row?.querySelector("button")?.focus({ preventScroll: true });
  };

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

  const people = useCrew(
    tripId,
    { id: user?.id, name: me, here: isOnline, host: trip.organiserName },
    presenceMembers,
  );

  return (
    <div className="room" data-testid="guest-room-view">
      <ScrollHero
        compact
        destination={trip.destination}
        lead={
          (user as any)?.isRoomGuest ? undefined : (
            <Link href="/app/trips" className="hero-lead" aria-label="Your trips">
              <ArrowLeft aria-hidden size={22} />
            </Link>
          )
        }
        action={
          <>
            {statusGone && left > 0 && (
              <button
                type="button"
                className="btn btn-main btn-sm"
                onClick={jump}
                data-testid="vote-jump-bar"
              >
                {left} to vote
              </button>
            )}
            {!(user as any)?.isRoomGuest && <AtlasTriggerButton />}
          </>
        }
      >
        <p className="stage-line">{tripDates(trip.days, trip.startDate, trip.endDate)}</p>
      </ScrollHero>

      <main className="room-sheet">
        {!isOnline && (
          <p className="room-offline" role="status">
            You're offline. You can read the plan; voting is back when you are.
          </p>
        )}

        <div className="room-split">
          <VotePrompt total={spots.length} left={left} onJump={jump} statusRef={status} />
          <div className="room-plan">
            {spots.length > 0 && (
              <DayStrip
                current={currentDay}
                days={plan.map((d) => ({ ...d, count: d.spots.length }))}
              />
            )}
            <section className="plan" aria-label="Spots to vote on">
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
                        const { net, voted, words } = tally(act, mine);
                        const cheer = `${me === "You" ? "You're" : `${me}'s`} in`;
                        return (
                          <li
                            key={id}
                            id={`spot-${id}`}
                            className={`spot spot-vote${mine === -1 ? " spot-skipped" : ""}`}
                            data-testid={`ticket-${id}`}
                          >
                            <SpotTime time={act.time} />
                            <div>
                              <h3>{title}</h3>
                              {act.title && act.placeName && (
                                <p className="spot-place">{act.placeName}</p>
                              )}
                            </div>
                            <Score
                              net={net}
                              voted={voted}
                              detail={
                                words && (
                                  <span className="sr-only" data-testid={`vote-count-${id}`}>
                                    {words}
                                  </span>
                                )
                              }
                            />
                            <div
                              className="spot-actions"
                              role="group"
                              aria-label={`Vote on ${title}`}
                            >
                              <button
                                type="button"
                                className="btn"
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
          </div>
          <TripBrief top={top}>
            <Crew people={people} />
          </TripBrief>
        </div>
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
      </main>
    </div>
  );
}
