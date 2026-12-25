import { useAuthStore } from "@/store";
import { useLocation } from "wouter";
import { Still } from "@/components/page/PageParts";
import React, { useEffect } from "react";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading } = useAuthStore();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      // Come back here after signing in instead of always landing on Home.
      const here = window.location.pathname + window.location.search;
      setLocation(`/signin?returnTo=${encodeURIComponent(here)}`);
    }
  }, [isLoading, isAuthenticated, setLocation]);

  if (isLoading) {
    return (
      <div className="page">
        <Still label="Opening TripMate" />
      </div>
    );
  }

  if (!isAuthenticated) return null;

  return <>{children}</>;
}
