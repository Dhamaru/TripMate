import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, Link, useLocation } from "wouter";
import { useAuthStore } from "@/store";
import { apiRequestJson } from "@/lib/queryClient";
import { useTheme } from "@/components/layout/ThemeProvider";
import { WifiOff, RefreshCw, AlertCircle, Sun, Moon } from "lucide-react";

interface InvitePreview {
  destination: string;
  days: number;
  groupSize: number;
  travelStyle: string;
  memberCount: number;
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

  const previewSpots = useMemo(() => {
    if (!room?.itinerary) return [];
    const flat = room.itinerary.flatMap((d) => d.activities || []);
    return [...flat]
      .sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99"))
      .slice(0, 2);
  }, [room]);

  return (
    <div className="min-h-screen bg-[hsl(var(--background))] text-[hsl(var(--foreground))] font-sans-clean">
      <div className="max-w-lg mx-auto px-4 sm:px-6 py-6 sm:py-10">
        <div className="flex justify-end mb-4">
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors"
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {isLoading && isOnline && (
          <div
            className="rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-6 space-y-4"
            data-testid="invite-loading"
          >
            <div className="h-8 w-1/2 rounded bg-[#e8dfd0] animate-pulse" />
            <div className="h-4 w-2/3 rounded bg-[#e8dfd0] animate-pulse" />
            <div className="h-11 rounded-xl bg-[#e8dfd0] animate-pulse" />
          </div>
        )}

        {!isLoading && isOfflineState && (
          <div
            className="rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-8 text-center"
            data-testid="invite-offline"
          >
            <WifiOff className="w-7 h-7 mx-auto mb-3 text-[#163F73]" />
            <h1 className="font-display text-2xl font-bold text-[#16283f] mb-2">You&apos;re offline</h1>
            <p className="text-sm text-[#16283f]/75 mb-6">
              Check your connection, then tap retry.
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 rounded-xl bg-[#163F73] text-white text-sm font-semibold"
            >
              <RefreshCw className="w-4 h-4" />
              Try again
            </button>
          </div>
        )}

        {!isLoading && !isOfflineState && isExpired && (
          <div
            className="rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-8 text-center"
            data-testid="invite-expired"
          >
            <h1 className="font-display text-2xl font-bold text-[#16283f] mb-2">
              This invite link expired
            </h1>
            <p className="text-sm text-[#16283f]/75 mb-6">
              Ask the organizer for a fresh link.
            </p>
            <Link
              href="/"
              className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl border border-[#16283f]/25 text-sm font-semibold text-[#16283f]"
            >
              Back to TripMate
            </Link>
          </div>
        )}

        {!isLoading && !isOfflineState && (isInvalid || isOtherError || (!room && !error)) && (
          <div
            className="rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-8 text-center"
            data-testid="invite-invalid"
          >
            <AlertCircle className="w-7 h-7 mx-auto mb-3 text-[#b3261e]" />
            <h1 className="font-display text-2xl font-bold text-[#16283f] mb-2">
              {isOtherError ? "Couldn't load this invite" : "Invite link not found"}
            </h1>
            <p className="text-sm text-[#16283f]/75 mb-6">
              {isOtherError ? "Please try again." : "This link is invalid or turned off."}
            </p>
            <Link
              href="/"
              className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl border border-[#16283f]/25 text-sm font-semibold text-[#16283f]"
            >
              Go to TripMate
            </Link>
          </div>
        )}

        {!isLoading && !isOfflineState && room && (
          <div className="space-y-4" data-testid="invite-preview">
            {/* Main Join Ticket */}
            <form
              onSubmit={handleJoin}
              className="rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-5 sm:p-6 space-y-4"
              data-testid="invite-join-form"
            >
              <div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#16283f] leading-tight">
                  {room.destination}
                </h1>
                <p className="font-mono-data text-xs text-[#16283f]/70 mt-1">
                  {room.days} {room.days === 1 ? "day" : "days"}
                </p>
              </div>

              {Array.isArray(room.memberNames) && room.memberNames.length > 0 && (
                <p className="text-sm text-[#16283f]/80">
                  In the room: {room.memberNames.join(", ")}
                </p>
              )}

              <div className="border-t-2 border-dashed border-[#c9bfa9]" />

              {!isAuthenticated && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="join-nickname"
                    className="font-mono-data text-[11px] uppercase tracking-wider text-[#16283f]/70 block"
                  >
                    Your nickname
                  </label>
                  <input
                    id="join-nickname"
                    type="text"
                    minLength={2}
                    maxLength={24}
                    placeholder="e.g. Rohan"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[#16283f]/25 bg-white px-4 text-sm text-[#16283f] outline-none focus:border-[#163F73]"
                  />
                </div>
              )}

              {joinError && (
                <p className="text-xs font-medium text-[#b3261e]" role="alert">
                  {joinError}
                </p>
              )}

              <button
                type="submit"
                disabled={isJoining}
                className="w-full min-h-[44px] rounded-xl bg-[#163F73] hover:bg-[#0F2C52] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                data-testid="button-join-room"
              >
                {isJoining ? "Joining..." : "Join and vote"}
              </button>
            </form>

            {/* 2 Preview Spots Below */}
            {previewSpots.map((act, idx) => {
              const votes = act.votes ?? 0;
              return (
                <div
                  key={act.id ?? idx}
                  className="rounded-2xl bg-[#fbf6ea] text-[#16283f] border border-[#d6ccb4] p-4 space-y-3"
                >
                  <div className="flex items-baseline gap-3">
                    {act.time && (
                      <span className="font-mono-data text-xs font-semibold text-[#16283f]/70 shrink-0">
                        {act.time}
                      </span>
                    )}
                    <span className="text-sm font-semibold text-[#16283f]">
                      {act.title || act.placeName}
                    </span>
                  </div>
                  <div className="border-t-2 border-dashed border-[#c9bfa9]" />
                  <p className="font-mono-data text-xs text-[#16283f]/70">
                    {votes > 0 ? `+${votes}` : votes} votes
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
