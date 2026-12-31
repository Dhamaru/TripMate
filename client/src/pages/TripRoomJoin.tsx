import { cityLine, hasCities, routeLine, type Place } from "@shared/places";
import { Empty } from "@/components/page/PageParts";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, Link, useLocation } from "wouter";
import { useAuthStore } from "@/store";
import { apiRequestJson, inviteQuery, queryClient } from "@/lib/queryClient";
import { ConsentBoxes, useConsent } from "@/components/page/ConsentBoxes";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { joinAfter, joinDone, joinWaiting } from "@/lib/joinAfter";
import { rememberHost } from "@/lib/roomHost";
import { useTripPhoto } from "@/lib/tripPhoto";
import type { ImageCredit } from "@/types/api.types";
import { tally } from "@/lib/votes";
import { askAboutNotifications } from "@/lib/push";
import { EverybodysIn } from "@/components/room/EverybodysIn";
import { ScrollHero, useScrolledPast } from "@/components/room/ScrollHero";
import {
  DayName,
  Crew,
  RoomLoading,
  RoomNotice,
  Score,
  SpotTime,
  dayDate,
  placeLine,
  sortByTime,
  tripDates,
} from "@/components/room/RoomParts";

interface InvitePreview {
  /** Only sent to someone who has already joined. */
  tripId?: string;
  destination: string;
  places?: Place[];
  /** A Wikipedia photo, always with its credit. */
  imageUrl?: string;
  imageCredit?: ImageCredit;
  days: number;
  startDate?: string;
  endDate?: string;
  groupSize: number;
  travelStyle: string;
  memberCount: number;
  /** The organiser comes first. */
  memberNames?: string[];
  itinerary?: Array<{
    day?: number;
    dayIndex?: number;
    activities: Array<{
      id?: string;
      title?: string;
      placeName?: string;
      time?: string;
      votes?: number;
      vibeSignals?: string[];
    }>;
  }>;
}

/** Once the form has scrolled away, the way back to it sits in the bar. */
function JoinLink({ form }: { form: RefObject<HTMLFormElement> }) {
  const [past, watch] = useScrolledPast();
  useEffect(() => watch(form.current), [form, watch]);
  if (!past) return null;
  return (
    <button
      type="button"
      className="btn btn-main btn-sm"
      data-testid="button-back-to-join"
      onClick={() => {
        form.current?.scrollIntoView({ block: "center" });
        form.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
      }}
    >
      Join
    </button>
  );
}

export default function TripRoomJoin() {
  const { inviteToken } = useParams<{ inviteToken: string }>();
  const [, navigate] = useLocation();
  const { isAuthenticated, user, checkSession } = useAuthStore();
  const [displayName, setDisplayName] = useState("");
  const [joinError, setJoinError] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [isIn, setIsIn] = useState(false);
  const joinRequestId = useMemo(
    () =>
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}_${Math.random().toString(36).slice(2)}`,
    [],
  );
  const isOnline = useOnlineStatus();
  const consent = useConsent();
  const form = useRef<HTMLFormElement>(null);

  const {
    data: room,
    isLoading,
    error,
    refetch,
  } = useQuery({
    ...inviteQuery<InvitePreview>(inviteToken || ""),
    // main.tsx has already asked; don't ask twice.
    staleTime: 10_000,
    enabled: Boolean(inviteToken) && isOnline,
  });

  const image = useTripPhoto(room?.destination, room);

  // Someone already on the trip can still come back through an expired link.
  const expired = (error as any)?.status === 410;
  const { data: back, isLoading: isReturning } = useQuery({
    queryKey: ["invite-return", inviteToken],
    queryFn: () =>
      apiRequestJson<{ tripId: string }>(
        "POST",
        `/api/v1/trips/invite/${encodeURIComponent(inviteToken || "")}/join`,
        {},
      ),
    enabled: expired && isAuthenticated,
    retry: false,
  });
  const host = room?.memberNames?.[0];
  const backTo = back?.tripId ?? room?.tripId;
  useEffect(() => {
    if (!backTo) return;
    rememberHost(backTo, host);
    navigate(`/app/trips/${backTo}`, { replace: true });
  }, [backTo, host, navigate]);

  // They left by this link: the start page, and nothing about the trip.
  const left = Boolean((error as any)?.left);
  useEffect(() => {
    if (!left) return;
    navigate("/", { replace: true });
  }, [left, navigate]);

  // Back from signing in with the account they chose to join as. Whatever the
  // invite says now, that was the one automatic try.
  const isRoomGuest = Boolean(user?.isRoomGuest);
  const answered = isAuthenticated && !isRoomGuest && Boolean(room || error);
  useEffect(() => {
    if (!answered) return;
    const waiting = joinWaiting() === inviteToken;
    joinDone();
    if (waiting && room && !backTo) void handleJoin();
    // Once, when both the account and the invite are here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answered, inviteToken]);

  const handleJoin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setJoinError("");
    const cleanName = displayName.trim();
    if (!isAuthenticated && (cleanName.length < 2 || cleanName.length > 24)) {
      setJoinError("Enter a name between 2 and 24 characters.");
      document.getElementById("join-nickname")?.focus();
      return;
    }
    if (!isAuthenticated && !consent.check()) return;
    setIsJoining(true);
    try {
      const res = await apiRequestJson<{ tripId: string }>(
        "POST",
        `/api/v1/trips/invite/${encodeURIComponent(inviteToken || "")}/join`,
        isAuthenticated
          ? {}
          : { displayName: cleanName, joinRequestId, over18: true, agreed: true },
      );
      setIsIn(true);
      rememberHost(res.tripId, host);
      askAboutNotifications();
      await checkSession();
      navigate(`/app/trips/${res.tripId}?vote=first`);
      // The preview still says they haven't joined; ask again if they come back.
      queryClient.removeQueries({ queryKey: inviteQuery(inviteToken || "").queryKey });
    } catch (err: any) {
      // They left in another tab since this page opened.
      if (err?.status === 404) void refetch();
      setJoinError(err?.message || "Couldn't join this room. Try again.");
    } finally {
      setIsJoining(false);
    }
  };

  const retry = (
    <button type="button" className="btn btn-main" onClick={() => void refetch()}>
      Try again
    </button>
  );
  const goHome = (
    <Link href="/" className="btn">
      Go to TripMate
    </Link>
  );

  if (!room || backTo) {
    const status = (error as any)?.status as number | undefined;
    if (!isOnline || (error && !status)) {
      return (
        <RoomNotice
          testId="invite-offline"
          title="You're offline"
          body="Check your connection, then try again. Your invite still works."
          action={retry}
        />
      );
    }
    if (isLoading || isReturning || backTo || left)
      return <RoomLoading testId="invite-loading" label="Opening your invite" />;
    if (status === 410) {
      return (
        <RoomNotice
          testId="invite-expired"
          title="This link has expired"
          body="Ask whoever sent it for a fresh one. The trip is still there."
          action={goHome}
        />
      );
    }
    const notFound = status === 404 || !error;
    return (
      <RoomNotice
        testId="invite-invalid"
        title={notFound ? "No trip at this link" : "The invite didn't load"}
        body={
          notFound
            ? "The link may be cut short or switched off. Ask your friend to send it again."
            : "Something went wrong on our side. Try again in a moment."
        }
        action={notFound ? goHome : retry}
      />
    );
  }

  const names = room.memberNames ?? [];
  const days = (room.itinerary ?? []).filter((d) => d.activities?.length);

  const problem = (joinError || !isOnline) && (
    <p id="join-error" className="room-error" role="alert">
      {joinError || "You're offline. Reconnect to join."}
    </p>
  );

  return (
    <div className="room" data-testid="invite-preview">
      <ScrollHero destination={room.destination} image={image} action={<JoinLink form={form} />}>
        <p className="stage-line">
          {host && host !== "Guest" ? `${host} wants you on this trip.` : "You're invited."}
          <span>{tripDates(room.days, room.startDate, room.endDate)}</span>
          {hasCities(room) && <span data-testid="trip-route">{routeLine(room)}</span>}
        </p>
      </ScrollHero>

      <main className="room-sheet">
        <form
          ref={form}
          onSubmit={handleJoin}
          className="join"
          data-testid="invite-join-form"
          noValidate
        >
          <EverybodysIn
            joined={room.memberCount + (isIn ? 1 : 0)}
            groupSize={room.groupSize}
            youreIn={isIn}
          />
          <div className="join-row">
            {!isAuthenticated && <ConsentBoxes {...consent.props} />}
            {!isAuthenticated && (
              <div>
                <label htmlFor="join-nickname">Your name</label>
                <input
                  id="join-nickname"
                  type="text"
                  autoComplete="given-name"
                  autoCapitalize="words"
                  enterKeyHint="go"
                  maxLength={24}
                  placeholder="What your friends call you"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  aria-invalid={Boolean(joinError)}
                  aria-describedby={joinError ? "join-error" : undefined}
                />
                {problem}
              </div>
            )}
            {isAuthenticated && problem}
            <button
              type="submit"
              disabled={isJoining || !isOnline}
              className="btn btn-main"
              data-testid="button-join-room"
            >
              {isJoining ? "Joining" : "I'm in"}
            </button>
            {(!isAuthenticated || isRoomGuest) && (
              <div className="join-account" data-testid="join-account">
                <p>{isRoomGuest ? "Or use your account" : "Or join with an account"}</p>
                {(["signin", "signup"] as const).map((to) => (
                  <Link
                    key={to}
                    href={`/${to}?returnTo=/join/${encodeURIComponent(inviteToken || "")}`}
                    className="btn"
                    onClick={() => joinAfter(inviteToken || "")}
                    data-testid={`join-${to}`}
                  >
                    {to === "signin" ? "Log in" : "Sign up"}
                  </Link>
                ))}
              </div>
            )}
          </div>
          <Crew
            people={names.map((name) => ({ name }))}
            you={isAuthenticated ? user?.firstName || "" : displayName}
          />
        </form>

        <section className="plan plan-wide" aria-label="The plan so far">
          {days.length === 0 && (
            <Empty trail title="No plan yet">
              Join now and you'll see spots as they're added.
            </Empty>
          )}
          {days.map((d, i) => {
            const index = d.dayIndex ?? i;
            return (
              <div className="plan-day" key={index}>
                <header>
                  <DayName n={d.day ?? index + 1} city={cityLine(room, index)} />
                  <p className="plan-date">{dayDate(room.startDate, index)}</p>
                </header>
                <ol>
                  {sortByTime(d.activities).map((a, k) => {
                    return (
                      <li className="spot" key={a.id ?? k}>
                        <SpotTime time={a.time} />
                        <div>
                          <h3>{a.title || a.placeName}</h3>
                          {placeLine(a) && <p className="spot-place">{placeLine(a)}</p>}
                        </div>
                        <Score {...tally(a, 0)} />
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </section>
      </main>
    </div>
  );
}
