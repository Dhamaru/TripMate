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
  const [path, navigate] = useLocation();
  // A room guest can turn their place into an account, but not sign in to another.
  const isAuthenticated = signedIn && !(user?.isRoomGuest && path === "/signup");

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
