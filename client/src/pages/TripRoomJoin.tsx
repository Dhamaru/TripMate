import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, Link, useLocation } from "wouter";
import { useAuthStore } from "@/store";
import { apiRequestJson } from "@/lib/queryClient";
import { TripMateLogo } from "@/components/TripMateLogo";
import { OptimizedImage } from "@/components/ui/OptimizedImage";
import { useTheme } from "@/components/layout/ThemeProvider";
import { Clock, Users, MapPin, WifiOff, RefreshCw, AlertCircle, ThumbsUp, Sun, Moon } from "lucide-react";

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
  const { theme, setTheme } = useTheme();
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
      <header className="border-b border-[hsl(var(--border))] px-4 sm:px-6 py-3.5 flex items-center justify-between">
        <Link href="/">
          <TripMateLogo size="sm" />
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors"
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <span className="stamp text-[11px]" style={{ color: "var(--ink-blue-text)" }}>
            Trip Room
          </span>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {isLoading && isOnline && (
          <div
            className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-6 space-y-4"
            data-testid="invite-loading"
          >
            <div className="h-28 rounded-xl bg-[hsl(var(--muted))] animate-pulse" />
            <div className="h-7 w-2/3 rounded bg-[hsl(var(--muted))] animate-pulse" />
            <div className="h-11 rounded-xl bg-[hsl(var(--muted))] animate-pulse" />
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
            <h1 className="font-display text-2xl font-bold mb-2">
              {isOtherError ? "Couldn't load this invite" : "Invite link not found"}
            </h1>
            <p className="text-sm text-[hsl(var(--muted-foreground))] mb-6">
              {isOtherError
                ? "Something went wrong on our end. Try again in a moment."
                : "This link is invalid or the trip organizer turned it off."}
            </p>
            <div className="flex items-center justify-center gap-3">
              {isOtherError && (
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="stamp-press inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--ink-blue)] text-white text-sm font-semibold"
                >
                  Retry
                </button>
              )}
              <Link
                href="/"
                className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl border border-[hsl(var(--border))] text-sm font-semibold hover:bg-[hsl(var(--muted))] transition-colors"
              >
                Go to TripMate
              </Link>
            </div>
          </div>
        )}

        {!isLoading && !isOfflineState && room && (
          <div
            className="rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] overflow-hidden"
            data-testid="invite-preview"
          >
            {/* Passport Bio-Data Header */}
            <div className="relative h-36 sm:h-44 overflow-hidden border-b border-[hsl(var(--border))]">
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
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
              <div className="absolute top-3 right-3">
                <span className="stamp text-[10px] bg-[hsl(var(--card))]/90 text-[var(--ink-blue-text)]">
                  Passport Invite
                </span>
              </div>
              <div className="absolute bottom-3.5 left-4 right-4">
                <p className="font-mono-data text-[10px] uppercase tracking-[0.14em] text-white/80 mb-0.5">
                  Destination
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight">
                  {room.destination}
                </h1>
              </div>
            </div>

            {/* Who's in + Manifest */}
            <div className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm text-[hsl(var(--muted-foreground))] border-b border-[hsl(var(--border))]">
              <span className="flex items-center gap-1.5 font-mono-data text-[hsl(var(--foreground))]">
                <Users className="w-4 h-4 text-[var(--transit-green-text)]" />
                {room.memberCount} {room.memberCount === 1 ? "person" : "people"} in room
              </span>
              <span className="flex items-center gap-1.5 font-mono-data">
                <Clock className="w-4 h-4" /> {room.days} {room.days === 1 ? "day" : "days"}
              </span>
              {room.travelStyle && (
                <span className="flex items-center gap-1.5 capitalize">
                  <MapPin className="w-4 h-4" /> {room.travelStyle}
                </span>
              )}
            </div>

            {/* What to do next: Primary Join Action */}
            <form
              onSubmit={handleJoin}
              className="p-4 sm:p-5 space-y-3 bg-[hsl(var(--background))]/40"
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
                    className="w-full min-h-[44px] rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 text-sm text-[hsl(var(--foreground))] outline-none focus:border-[var(--ink-blue-text)]"
                  />
                </>
              ) : (
                <p className="text-sm text-[hsl(var(--muted-foreground))]">
                  You're signed in. Open the room to vote on the plan.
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
                {isJoining
                  ? "Joining..."
                  : isAuthenticated
                    ? "Open Trip Room"
                    : "Join Trip Room & Vote"}
              </button>
            </form>

            {/* Perforated Ticket-Stub Itinerary Preview */}
            <div className="perforated-edge p-4 sm:p-5">
              <p className="label-xs text-[hsl(var(--muted-foreground))] mb-3">
                Spots to vote on
              </p>
              {Array.isArray(room.itinerary) && room.itinerary.length > 0 ? (
                <div className="space-y-4">
                  {room.itinerary.map((day, i) => (
                    <div key={i} className={i > 0 ? "perforated-edge pt-4" : ""}>
                      <h2 className="font-display text-base font-bold mb-2">
                        Day {day.day ?? (day.dayIndex != null ? day.dayIndex + 1 : i + 1)}
                      </h2>
                      <div className="space-y-1.5">
                        {(day.activities || []).map((act, j) => (
                          <div
                            key={act.id ?? j}
                            className="flex items-center justify-between gap-3 py-1 text-sm"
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
                  No spots added yet — join to be ready when the plan drops.
                </p>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
