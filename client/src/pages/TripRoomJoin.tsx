import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, Link, useLocation } from "wouter";
import { useAuthStore } from "@/store";
import { apiRequestJson } from "@/lib/queryClient";
import { TripMateLogo } from "@/components/TripMateLogo";
import { OptimizedImage } from "@/components/ui/OptimizedImage";
import { Clock, Users, MapPin, WifiOff, RefreshCw, AlertCircle, ThumbsUp } from "lucide-react";

interface InvitePreview {
  destination: string;
  days: number;
  startDate?: string;
  endDate?: string;
  groupSize: number;
  travelStyle: string;
  currency?: string;
  imageUrl?: string;
  imageCaption?: string;
  memberCount: number;
  itinerary?: Array<{
    day?: number;
    dayIndex?: number;
    activities: Array<{
      id?: string;
      title?: string;
      placeName?: string;
      time?: string;
      type?: string;
      votes?: number;
    }>;
  }>;
}

export default function TripRoomJoin() {
  const { inviteToken } = useParams<{ inviteToken: string }>();
  const [, navigate] = useLocation();
  const { isAuthenticated, checkSession } = useAuthStore();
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
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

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
      setJoinError("Enter a nickname between 2 and 24 characters.");
      return;
    }
    setIsJoining(true);
    try {
      const res = await apiRequestJson<{ tripId: string }>(
        "POST",
        `/api/v1/trips/invite/${encodeURIComponent(inviteToken || "")}/join`,
        isAuthenticated ? {} : { displayName: cleanName, joinRequestId },
      );
      await checkSession();
      navigate(`/app/trips/${res.tripId}`);
    } catch (err: any) {
      setJoinError(err?.message || "Could not join this Trip Room.");
    } finally {
      setIsJoining(false);
    }
  };

  const status = (error as any)?.status as number | undefined;
  const isExpired = status === 410;
  const isInvalid = status === 404;
  const isOfflineState = !isOnline || (Boolean(error) && !status);
  const isOtherError = Boolean(error) && Boolean(status) && !isExpired && !isInvalid;

  return (
    <div className="min-h-screen bg-[hsl(var(--background))] text-[hsl(var(--foreground))] font-sans-clean">
      <header className="border-b border-[hsl(var(--border))] px-4 sm:px-6 py-4 flex items-center justify-between">
        <Link href="/">
          <TripMateLogo size="sm" />
        </Link>
        <span className="stamp text-[11px]" style={{ color: "var(--ink-blue-text)" }}>
          Trip Room
        </span>
      </header>

      <main className="max-w-xl mx-auto px-4 sm:px-6 py-8">
        {isLoading && isOnline && (
          <div
            className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-6 space-y-4"
            data-testid="invite-loading"
          >
            <div className="h-44 rounded-xl bg-[hsl(var(--muted))] animate-pulse" />
            <div className="h-6 w-2/3 rounded bg-[hsl(var(--muted))] animate-pulse" />
            <div className="h-4 w-1/2 rounded bg-[hsl(var(--muted))] animate-pulse" />
            <div className="space-y-2 pt-2">
              <div className="h-10 rounded-lg bg-[hsl(var(--muted))] animate-pulse" />
              <div className="h-10 rounded-lg bg-[hsl(var(--muted))] animate-pulse" />
            </div>
          </div>
        )}

        {!isLoading && isOfflineState && (
          <div
            className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-8 text-center"
            data-testid="invite-offline"
          >
            <div className="w-12 h-12 rounded-xl icon-tint-amber mx-auto mb-4 flex items-center justify-center">
              <WifiOff className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-bold mb-2">You're offline</h1>
            <p className="text-sm text-[hsl(var(--muted-foreground))] mb-6">
              Check your mobile data or Wi-Fi connection, then tap retry to open this Trip Room.
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="stamp-press inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 rounded-xl bg-[var(--ink-blue)] hover:bg-[#0F2C52] text-white text-sm font-semibold transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Try again
            </button>
          </div>
        )}

        {!isLoading && !isOfflineState && isExpired && (
          <div
            className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-8 text-center"
            data-testid="invite-expired"
          >
            <span className="stamp text-[11px] mb-4 inline-block text-[var(--stamp-red-text)]">
              Expired
            </span>
            <h1 className="font-display text-2xl font-bold mb-2">This invite link expired</h1>
            <p className="text-sm text-[hsl(var(--muted-foreground))] mb-6">
              Invite links last 7 days. Ask your trip organizer to generate a fresh link in the room.
            </p>
            <Link
              href="/"
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl border border-[hsl(var(--border))] text-sm font-semibold hover:bg-[hsl(var(--muted))] transition-colors"
            >
              Back to TripMate
            </Link>
          </div>
        )}

        {!isLoading && !isOfflineState && (isInvalid || isOtherError || (!room && !error)) && (
          <div
            className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-8 text-center"
            data-testid="invite-invalid"
          >
            <div className="w-12 h-12 rounded-xl icon-tint-red mx-auto mb-4 flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-bold mb-2">Invite link not found</h1>
            <p className="text-sm text-[hsl(var(--muted-foreground))] mb-6">
              This link is invalid or the trip organizer turned it off.
            </p>
            <Link
              href="/"
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl border border-[hsl(var(--border))] text-sm font-semibold hover:bg-[hsl(var(--muted))] transition-colors"
            >
              Go to TripMate
            </Link>
          </div>
        )}

        {!isLoading && !isOfflineState && room && (
          <div className="space-y-6" data-testid="invite-preview">
            <div className="rounded-2xl overflow-hidden border border-[hsl(var(--border))] relative h-48">
              {room.imageUrl ? (
                <OptimizedImage
                  src={room.imageUrl}
                  alt={room.destination}
                  className="w-full h-full"
                  fallback={<div className="hero-fallback-ink w-full h-full" />}
                />
              ) : (
                <div className="hero-fallback-ink w-full h-full" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
              <div className="absolute bottom-4 left-4 right-4">
                <span className="stamp text-[11px] mb-2 inline-block bg-[hsl(var(--card))] text-foreground">
                  Trip Room Invite
                </span>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight">
                  {room.destination}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-sm text-[hsl(var(--muted-foreground))]">
              <span className="flex items-center gap-1.5 font-mono-data">
                <Clock className="w-4 h-4" /> {room.days} {room.days === 1 ? "day" : "days"}
              </span>
              <span className="flex items-center gap-1.5 font-mono-data">
                <Users className="w-4 h-4" /> {room.memberCount}{" "}
                {room.memberCount === 1 ? "member" : "members"} in room
              </span>
              {room.travelStyle && (
                <span className="flex items-center gap-1.5 capitalize">
                  <MapPin className="w-4 h-4" /> {room.travelStyle}
                </span>
              )}
            </div>

            <form
              onSubmit={handleJoin}
              className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5 space-y-3"
              data-testid="invite-join-form"
            >
              {!isAuthenticated ? (
                <>
                  <label
                    htmlFor="join-nickname"
                    className="label-xs text-[hsl(var(--muted-foreground))] block"
                  >
                    What should the group call you?
                  </label>
                  <input
                    id="join-nickname"
                    type="text"
                    minLength={2}
                    maxLength={24}
                    placeholder="e.g. Rohan"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 text-sm text-[hsl(var(--foreground))] outline-none focus:border-[var(--ink-blue-text)]"
                  />
                </>
              ) : (
                <p className="text-sm text-[hsl(var(--muted-foreground))]">
                  You're signed in. Tap below to enter this Trip Room.
                </p>
              )}

              {joinError && (
                <p className="text-xs font-medium text-[var(--stamp-red-text)]" role="alert">
                  {joinError}
                </p>
              )}

              <button
                type="submit"
                disabled={isJoining}
                className="stamp-press w-full min-h-[44px] rounded-xl bg-[var(--ink-blue)] hover:bg-[#0F2C52] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                data-testid="button-join-room"
              >
                {isJoining ? "Joining..." : isAuthenticated ? "Open Trip Room" : "Join Trip Room"}
              </button>
            </form>

            <div className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
              <p className="label-xs text-[hsl(var(--muted-foreground))] mb-3">
                Itinerary Preview
              </p>
              {Array.isArray(room.itinerary) && room.itinerary.length > 0 ? (
                <div className="space-y-5">
                  {room.itinerary.map((day, i) => (
                    <div key={i} className={i > 0 ? "perforated-edge pt-4" : ""}>
                      <h2 className="font-display text-base font-bold mb-2">
                        Day {day.day ?? (day.dayIndex != null ? day.dayIndex + 1 : i + 1)}
                      </h2>
                      <div className="space-y-2">
                        {(day.activities || []).map((act, j) => (
                          <div
                            key={act.id ?? j}
                            className="flex items-center justify-between gap-3 py-1.5 text-sm"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {act.time && (
                                <span className="font-mono-data text-xs text-[hsl(var(--muted-foreground))] flex-shrink-0">
                                  {act.time}
                                </span>
                              )}
                              <span className="truncate">{act.title || act.placeName}</span>
                            </div>
                            <span className="inline-flex items-center gap-1 font-mono-data text-xs text-[hsl(var(--muted-foreground))] flex-shrink-0">
                              <ThumbsUp className="w-3.5 h-3.5" />
                              {act.votes ?? 0}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-[hsl(var(--muted-foreground))]">
                  No activities added yet.
                </p>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
