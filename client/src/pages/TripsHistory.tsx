import { routeLine } from "@shared/places";
import { useQuery } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Empty, PageHead, Still } from "@/components/page/PageParts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/hooks/useAuth";
import { Link, useLocation } from "wouter";
import type { Trip } from "@shared/schema";
import { useToast } from "@/hooks/use-toast";
import { isUnauthorizedError } from "@/lib/authUtils";
import { logError } from "@/lib/logger";
import { TripCard, type CardTrip } from "@/components/dashboard/TripCard";

export default function TripsHistory() {
  const { isAuthenticated, isLoading } = useAuth();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  // UX-audit finding: no way to sort My Trips once a user has more than a
  // handful — always server/creation order. "newest" mirrors that as the
  // default so existing behavior doesn't change until a user picks one.
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "destination" | "upcoming">("newest");

  const {
    data: trips,
    isLoading: tripsLoading,
    error,
    refetch,
  } = useQuery<Trip[]>({
    queryKey: ["/api/v1/trips"],
    enabled: !isLoading && !!isAuthenticated,
  });

  useEffect(() => {
    if (error && !isLoading) {
      const msg = String((error as any)?.message || "");
      if (isUnauthorizedError(error as any)) {
        toast({
          title: "Session expired",
          description: "Please sign in again.",
          variant: "destructive",
        });
        try {
          logError("trips_history_unauthorized", { message: msg });
        } catch {}
        const t = setTimeout(() => navigate("/signin", { replace: true }), 500);
        return () => clearTimeout(t);
      }
      try {
        logError("trips_history_error", { message: msg });
      } catch {}
    }
  }, [error, isLoading]);

  // A short list needs no tools, and a filter nobody can see mustn't hide trips.
  const tools = (trips?.length ?? 0) >= 5;
  const filteredTrips = (trips ?? [])
    .filter((trip) => {
      if (!tools) return true;
      const dest = `${trip?.destination ?? ""}, ${routeLine(trip)}`.toLowerCase();
      const status = trip?.status ?? "planning";
      return (
        dest.includes(searchQuery.toLowerCase()) &&
        (statusFilter === "all" || status === statusFilter)
      );
    })
    .sort((a, b) => {
      if (sortBy === "destination") {
        return (a.destination ?? "").localeCompare(b.destination ?? "");
      }
      if (sortBy === "upcoming") {
        // Trips with a start date sort soonest-first; undated trips sink
        // to the bottom rather than sorting as "epoch 0" (soonest).
        const aTime = a.startDate ? new Date(a.startDate).getTime() : Infinity;
        const bTime = b.startDate ? new Date(b.startDate).getTime() : Infinity;
        return aTime - bTime;
      }
      // newest/oldest by Mongo ObjectId creation order (first 8 hex chars
      // are a timestamp) — trips don't carry a client-visible createdAt,
      // and id ordering is already how the unsorted list behaves today.
      const aId = String(a.id ?? "");
      const bId = String(b.id ?? "");
      return sortBy === "oldest" ? aId.localeCompare(bId) : bId.localeCompare(aId);
    });

  const filtering = tools && (Boolean(searchQuery) || statusFilter !== "all");

  return (
    <div className="split">
      <div className="split-stay">
        <PageHead
          title="Your trips"
          actions={
            trips?.length ? (
              <Link href="/app/planner" className="btn btn-main">
                New trip
              </Link>
            ) : undefined
          }
        />
        {tools && (
          <div className="mt-6 grid gap-4 min-[340px]:grid-cols-2">
            <div className="col-span-full">
              <Label htmlFor="trip-search">Find a trip</Label>
              <Input
                id="trip-search"
                type="search"
                placeholder="Place name"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="trip-status">Show</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger id="trip-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All trips</SelectItem>
                  <SelectItem value="planning">Planning</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="trip-sort">Order</Label>
              <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
                <SelectTrigger id="trip-sort">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest">Newest first</SelectItem>
                  <SelectItem value="oldest">Oldest first</SelectItem>
                  <SelectItem value="upcoming">Leaving soonest</SelectItem>
                  <SelectItem value="destination">Place, A to Z</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
      </div>

      <div>
        {tripsLoading ? (
          <Still label="Opening your trips" />
        ) : error && !trips && !isUnauthorizedError(error as any) ? (
          <Empty
            title="Your trips didn't load"
            action={
              <Button onClick={() => refetch()} data-testid="button-retry-trips">
                Try again
              </Button>
            }
          >
            They're safe. Check your connection and try again.
          </Empty>
        ) : filteredTrips.length === 0 ? (
          <Empty
            trail={!filtering}
            title={filtering ? "No trip matches" : "No trips yet"}
            action={
              !filtering ? (
                <Link href="/app/planner" className="btn btn-main btn-lg">
                  New trip
                </Link>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearchQuery("");
                    setStatusFilter("all");
                  }}
                >
                  Show all trips
                </Button>
              )
            }
          >
            {filtering
              ? "Try another name, or show every trip."
              : "Start one, then send your friends the link."}
          </Empty>
        ) : (
          <div className="trip-cards">
            {filteredTrips.map((trip) => (
              <TripCard key={trip.id} trip={trip as CardTrip} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
