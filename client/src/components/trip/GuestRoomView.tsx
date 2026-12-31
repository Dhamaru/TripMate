import { cityLine, hasCities, routeLine } from "@shared/places";
import { Empty } from "@/components/page/PageParts";
import { useRef, useState, type CSSProperties } from "react";
import { ArrowLeft } from "lucide-react";
import { DayStrip, TripBrief, VotePrompt, topThree } from "@/components/room/Overview";
import { MyStatus, OutNote } from "@/components/room/MyStatus";
import { Skipped, Voting } from "@/components/room/Voting";
import { GuestNotifications } from "@/components/room/GuestNotifications";
import { NotifyPrompt } from "@/components/trip/NotifyPrompt";
import { ScrollHero, useScrolledPast } from "@/components/room/ScrollHero";
import {
  DayName,
  Crew,
  Score,
  SpotTime,
  dayDate,
  fitLine,
  placeLine,
  sortByTime,
  tripDates,
} from "@/components/room/RoomParts";
import { Link } from "wouter";
import { AtlasTriggerButton } from "@/components/agent/AtlasTriggerButton";
import { useCrew } from "@/hooks/useCrew";
import { useTripPhoto } from "@/lib/tripPhoto";
import { useSpotFocus } from "@/hooks/useSpotFocus";
import { useLanding } from "@/hooks/useLanding";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import type { PresenceMember } from "@/hooks/usePresence";
import { apiRequestJson } from "@/lib/queryClient";
import { asVote, everyoneVoted, isClosed, isOut, stillIn, tally, type Vote } from "@/lib/votes";
import { useAuthStore } from "@/store";
import type { Trip } from "@/types/api.types";

interface GuestRoomViewProps {
  trip: Trip;
  presenceMembers: PresenceMember[];
}

export function GuestRoomView({ trip, presenceMembers }: GuestRoomViewProps) {
  const days = Array.isArray(trip.itinerary) ? trip.itinerary : [];
  const tripId = String(trip.id || trip._id);
  const user = useAuthStore((s) => s.user);
  const me = user?.firstName || "You";
  const isOnline = useOnlineStatus();
  const out = isOut(trip, String(user?.id ?? ""));
  const closed = isClosed(trip);

  // ponytail: a tap here outranks the server's copy for the rest of the visit,
  // so voting from a second tab won't change this one until it reloads.
  const [tapped, setTapped] = useState<Record<string, Vote>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [moment, setMoment] = useState<{ id: string; n: number } | null>(null);
  const [said, setAnnounce] = useState("");
  const wanted = useRef<Record<string, Vote>>({});
  const saved = useRef<Record<string, Vote>>({});
  const queue = useRef<Record<string, Promise<void>>>({});

  const voteOf = (act: any): Vote => (out ? 0 : (tapped[act.id] ?? asVote(act.myVote)));

  const savedVote = (act: any): Vote => (out ? 0 : (saved.current[act.id] ?? asVote(act.myVote)));

  const cast = (act: any, dayIndex: number, value: 1 | -1) => {
    const id = String(act.id);
    const next: Vote = voteOf(act) === value ? 0 : value;
    const before = asVote(act.myVote);
    const title = act.title || act.placeName;
    settle(id);
    setLastVoted(id);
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
        setFailed((f) => ({ ...f, [id]: false })); // draw it again as saved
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
  const left = out || closed ? 0 : spots.length - done;
  const top = topThree(
    plan.flatMap((d) =>
      d.spots.map((a) => ({
        id: String(a.id),
        title: a.title || a.placeName,
        day: d.label,
        score: tally(a, voteOf(a)).net,
        going: String(tally(a, voteOf(a)).going),
      })),
    ),
  );
  const { lit, litDay, announce, show, next, settle } = useSpotFocus(
    plan.flatMap((d) =>
      d.spots
        .filter((a) => a.id)
        .map((a) => ({
          id: String(a.id),
          title: a.title || a.placeName,
          day: d.label,
          dayIndex: d.index,
          voted: voteOf(a) !== 0,
        })),
    ),
  );

  const landed = useLanding(left > 0, next);
  // The stop they're at: the one pointed out, then the one they just voted on.
  const [lastVoted, setLastVoted] = useState("");
  const at = landed && !out && !closed ? (lit ?? lastVoted) : "";

  const [statusGone, status] = useScrolledPast();
  const image = useTripPhoto(trip.destination, trip);

  const people = useCrew(
    tripId,
    { id: user?.id, name: me, here: isOnline, out, host: trip.organiserName },
    presenceMembers,
  );

  return (
    <div className="room" data-testid="guest-room-view">
      <ScrollHero
        compact
        reveal
        image={image}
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
                onClick={next}
                data-testid="vote-jump-bar"
              >
                {left} to vote
              </button>
            )}
            {!(user as any)?.isRoomGuest && <AtlasTriggerButton />}
          </>
        }
      >
        <p className="stage-line">
          {tripDates(trip.days, trip.startDate, trip.endDate)}
          {hasCities(trip) && <span data-testid="trip-route">{routeLine(trip)}</span>}
        </p>
      </ScrollHero>

      <main className="room-sheet">
        {!isOnline && (
          <p className="room-offline" role="status">
            You're offline. You can read the plan; voting is back when you are.
          </p>
        )}

        {(user as any)?.isRoomGuest && (
          <p className="room-guest" data-testid="guest-note">
            <span>
              You're here as a guest: <strong>{me}</strong>.
            </span>{" "}
            <span>
              <Link
                href={`/signin?returnTo=/app/trips/${tripId}`}
                className="btn btn-sm"
                data-testid="guest-login"
              >
                Log in
              </Link>{" "}
              <Link href={`/signup?returnTo=/app/trips/${tripId}`} className="link">
                Create account
              </Link>
            </span>
          </p>
        )}

        <NotifyPrompt />

        <div className="room-split">
          {out ? (
            <OutNote tripId={tripId} />
          ) : spots.length === 0 ? (
            <div className="room-empty">
              <Empty trail title="Nothing to vote on yet" testId="guest-empty">
                Spots show up here as soon as someone adds them.
              </Empty>
            </div>
          ) : closed ? null : (
            <VotePrompt total={spots.length} left={left} onJump={next} statusRef={status} />
          )}
          <div className="room-plan">
            <Voting trip={trip} people={people} />
            {spots.length > 0 && (
              <DayStrip days={plan.map((d) => ({ ...d, count: d.spots.length }))} litDay={litDay} />
            )}
            <section className="plan" aria-label="Spots to vote on">
              {spots.length > 0 &&
                plan.map((d) => (
                  <div className="plan-day" id={`day-${d.label}`} data-day={d.index} key={d.index}>
                    <header>
                      <DayName n={d.label} city={cityLine(trip, d.index)} />
                      <p className="plan-date">{dayDate(trip.startDate, d.index)}</p>
                    </header>
                    {d.spots.length === 0 && <p className="plan-empty">Nothing planned yet.</p>}
                    <ol>
                      {d.spots.map((act, k) => {
                        const id = String(act.id ?? k);
                        const mine = voteOf(act);
                        const title = act.title || act.placeName;
                        const place = placeLine(act);
                        const cheer = `${me === "You" ? "You're" : `${me}'s`} in`;
                        return (
                          <li
                            key={id}
                            id={`spot-${id}`}
                            className={`spot spot-vote${mine === -1 ? " spot-skipped" : ""}${lit === id ? " spot-lit" : ""}`}
                            data-testid={`ticket-${id}`}
                          >
                            <SpotTime time={act.time} />
                            <div>
                              <h3>{title}</h3>
                              {place && <p className="spot-place">{place}</p>}
                            </div>
                            <div className="spot-score" data-testid={`vote-count-${id}`}>
                              <Score
                                {...tally(act, mine)}
                                allVoted={everyoneVoted(act, mine, savedVote(act), stillIn(trip))}
                              />
                            </div>
                            {!closed && (
                              <div
                                className="spot-actions"
                                role="group"
                                aria-label={`Vote on ${title}`}
                              >
                                <button
                                  type="button"
                                  className="btn"
                                  aria-pressed={mine === 1}
                                  disabled={!isOnline || !act.id || out}
                                  onClick={() => cast(act, d.index, 1)}
                                  data-testid={`vote-in-${id}`}
                                >
                                  I'm in
                                </button>
                                <button
                                  type="button"
                                  className="btn"
                                  aria-pressed={mine === -1}
                                  disabled={!isOnline || !act.id || out}
                                  onClick={() => cast(act, d.index, -1)}
                                  data-testid={`vote-skip-${id}`}
                                >
                                  Skip
                                </button>
                              </div>
                            )}
                            {at === id && (
                              <div className="spot-progress" data-testid="spot-progress">
                                <progress value={done} max={spots.length} aria-hidden="true" />
                                <span>
                                  {done} of {spots.length} voted
                                </span>
                                {mine !== 0 && left > 0 && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={next}
                                    data-testid="button-next-stop"
                                  >
                                    Next stop
                                  </button>
                                )}
                              </div>
                            )}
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
              {!closed && spots.length > 0 && done === spots.length && (
                <div className="plan-done" data-testid="all-voted">
                  <strong>That's every spot</strong>
                  Counts keep updating as your friends vote. Change yours any time.
                </div>
              )}
            </section>
            <Skipped trip={trip} />
          </div>
          <TripBrief top={top} onPick={show}>
            <Crew people={people} />
            <MyStatus tripId={tripId} out={out} />
            {(user as any)?.isRoomGuest && <GuestNotifications />}
          </TripBrief>
        </div>
        <p className="sr-only" aria-live="polite">
          {said}
        </p>
        <p className="sr-only" aria-live="polite" data-testid="spot-announce">
          {announce}
        </p>
      </main>
    </div>
  );
}
