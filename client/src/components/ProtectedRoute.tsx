import { useAuthStore } from "@/store";
import { useLocation } from "wouter";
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

  if (isLoading) {
    return (
      <div className="page">
        <Still label="Opening TripMate" />
      </div>
    );
  }

  if (!isAuthenticated) return null;

  // Friends who joined by nickname have a trip room and nothing else.
  if ((user as any)?.isRoomGuest && !/^\/app\/trips\/[^/]+\/?$/.test(path)) return <GuestHome />;

  return <>{children}</>;
}
