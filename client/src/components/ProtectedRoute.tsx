import { useAuthStore } from "@/store";
import { useLocation } from "wouter";
import { joinWaiting } from "@/lib/joinAfter";
import { Still } from "@/components/page/PageParts";
import React, { lazy, useEffect } from "react";

const GuestHome = lazy(() => import("@/components/GuestHome"));

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, user, guestEnded } = useAuthStore();
  const [path, setLocation] = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      // Come back here after signing in instead of always landing on Home. A trip
      // guest has nothing to sign back in to, so they start fresh. Replaced, so
      // Back doesn't bounce off this page again.
      const here = window.location.pathname + window.location.search;
      setLocation(guestEnded ? "/" : `/signin?returnTo=${encodeURIComponent(here)}`, {
        replace: true,
      });
    }
  }, [isLoading, isAuthenticated, guestEnded, setLocation]);

  // Google always comes back to Home; they were on their way into a trip.
  const isRoomGuest = Boolean(user?.isRoomGuest);
  const invite = isAuthenticated && !isRoomGuest && path === "/app/home" ? joinWaiting() : null;
  useEffect(() => {
    if (invite) setLocation(`/join/${invite}`, { replace: true });
  }, [invite, setLocation]);

  if (isLoading || invite) {
    return (
      <div className="page">
        <Still label="Opening TripMate" />
      </div>
    );
  }

  if (!isAuthenticated) return null;

  // Friends who joined by nickname have a trip room and nothing else.
  if (isRoomGuest && !/^\/app\/trips\/[^/]+\/?$/.test(path)) return <GuestHome />;

  return <>{children}</>;
}
