import { Still } from "@/components/page/PageParts";
import { afterAuth } from "@/lib/afterAuth";
import { useAuthStore } from "@/store";
import { useLocation } from "wouter";
import React, { useEffect } from "react";

interface PublicRouteProps {
  children: React.ReactNode;
}

export function PublicRoute({ children }: PublicRouteProps) {
  const { isAuthenticated: signedIn, isLoading, user } = useAuthStore();
  const [, navigate] = useLocation();
  // A room guest can take their place and votes to an account, new or their own.
  const isAuthenticated = signedIn && !user?.isRoomGuest;

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      // Replaced, so Back goes past the form instead of bouncing here again.
      navigate(afterAuth(), { replace: true });
    }
  }, [isLoading, isAuthenticated, navigate]);

  if (isLoading) {
    return (
      <div className="page">
        <Still label="Opening TripMate" />
      </div>
    );
  }

  if (isAuthenticated) return null;

  return <>{children}</>;
}

export default PublicRoute;
