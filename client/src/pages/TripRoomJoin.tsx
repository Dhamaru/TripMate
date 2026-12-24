import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, Link, useLocation } from "wouter";
import { useAuthStore } from "@/store";
import { apiRequestJson } from "@/lib/queryClient";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { rememberHost } from "@/lib/roomHost";
import {
  Crew,
  Room,
  RoomLoading,
  RoomNotice,
  SpotTime,
  Stage,
  dayDate,
  sortByTime,
  tripDates,
} from "@/components/room/RoomParts";

interface InvitePreview {
  destination: string;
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
    }>;
  }>;
}

export default function TripRoomJoin() {
  const { inviteToken } = useParams<{ inviteToken: string }>();
  const [, navigate] = useLocation();
  const { isAuthenticated, user, checkSession } = useAuthStore();
  const [displayName, setDisplayName] = useState("");
  const [joinError, setJoinError] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const joinRequestId = useMemo(
    () =>
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}_${Math.random().toString(36).slice(2)}`,
    [],
  );
  const isOnline = useOnlineStatus();

  const {
    data: room,
    isLoading,
    error,
    refetch,
  } = useQuery<InvitePreview>({
    queryKey: [`/api/v1/trips/invite/${inviteToken}`],
    queryFn: async () => {
      const res = await fetch(`/api/v1/trips/invite/${encodeURIComponent(inviteToken || "")}`);
      if (!res.ok) {
        const err: any = new Error(res.statusText || "Failed to load invite");
        err.status = res.status;
        throw err;
      }
      return res.json();
    },
    enabled: Boolean(inviteToken) && isOnline,
    retry: false,
  });

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError("");
    const cleanName = displayName.trim();
    if (!isAuthenticated && (cleanName.length < 2 || cleanName.length > 24)) {
      setJoinError("Enter a name between 2 and 24 characters.");
      document.getElementById("join-nickname")?.focus();
      return;
    }
    setIsJoining(true);
    try {
      const res = await apiRequestJson<{ tripId: string }>(
        "POST",
        `/api/v1/trips/invite/${encodeURIComponent(inviteToken || "")}/join`,
        isAuthenticated ? {} : { displayName: cleanName, joinRequestId },
      );
      rememberHost(res.tripId, room?.memberNames?.[0]);
      await checkSession();
      navigate(`/app/trips/${res.tripId}`);
    } catch (err: any) {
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

  if (!room) {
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
    if (isLoading) return <RoomLoading testId="invite-loading" label="Opening your invite" />;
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
  const host = names[0] && names[0] !== "Guest" ? names[0] : "";
  const days = (room.itinerary ?? []).filter((d) => d.activities?.length);

  const problem = (joinError || !isOnline) && (
    <p id="join-error" className="room-error" role="alert">
      {joinError || "You're offline. Reconnect to join."}
    </p>
  );

  return (
    <Room data-testid="invite-preview">
      <Stage destination={room.destination}>
        <p className="stage-line">
          {host ? `${host} wants you on this trip.` : "You're invited."}
          <span>{tripDates(room.days, room.startDate, room.endDate)}</span>
        </p>
      </Stage>

      <main className="room-main">
        <form onSubmit={handleJoin} className="join" data-testid="invite-join-form" noValidate>
          <Crew
            people={names.map((name) => ({ name }))}
            you={isAuthenticated ? user?.firstName || "" : displayName}
          />
          <div className="join-row">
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
              {isJoining ? "Joining" : "Join and vote"}
            </button>
          </div>
        </form>

        <section className="plan" aria-label="The plan so far">
          {days.length === 0 && (
            <p className="plan-empty">
              No plan yet. Join now and you'll see spots as they're added.
            </p>
          )}
          {days.map((d, i) => {
            const index = d.dayIndex ?? i;
            return (
              <div className="plan-day" key={index}>
                <header>
                  <h2>Day {d.day ?? index + 1}</h2>
                  <p className="plan-date">{dayDate(room.startDate, index)}</p>
                </header>
                <ol>
                  {sortByTime(d.activities).map((a, k) => {
                    const votes = a.votes ?? 0;
                    return (
                      <li className="spot" key={a.id ?? k}>
                        <SpotTime time={a.time} />
                        <div>
                          <h3>{a.title || a.placeName}</h3>
                          {a.title && a.placeName && <p className="spot-place">{a.placeName}</p>}
                          {votes > 0 && (
                            <div className="tally">
                              {Array.from({ length: Math.min(votes, 12) }, (_, n) => (
                                <i key={n} />
                              ))}
                              <span>{`+${votes} ${votes === 1 ? "vote" : "votes"}`}</span>
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </section>
      </main>
    </Room>
  );
}
