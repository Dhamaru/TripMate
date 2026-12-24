import { Still } from "@/components/page/PageParts";
import { afterAuth } from "@/lib/afterAuth";
import { useAuthStore } from "@/store";
import { useLocation } from "wouter";
import React, { useEffect } from "react";

interface PublicRouteProps {
  children: React.ReactNode;
}

export function PublicRoute({ children }: PublicRouteProps) {
  const { isAuthenticated, isLoading } = useAuthStore();
  const [, navigate] = useLocation();

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      navigate(afterAuth());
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
