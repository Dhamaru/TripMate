import { useState, useEffect } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { ConfirmDeleteButton } from "@/components/ConfirmDeleteButton";
import type { Trip } from "@/types/api.types";
import { type IItineraryDay, type IItineraryActivity } from "@shared/schema";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/components/ui/button";
import { GripVertical, Clock, MapPin, Edit2, Trash2, Plus, Navigation } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { ActivityFormDialog } from "./ActivityFormDialog";
import { useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useTripStore, useAuthStore } from "@/store";
import { ModelConfidenceBadge } from "./ModelConfidenceBadge";
import { AIReasoningPanel } from "./AIReasoningPanel";
import { AtlasDayButton } from "./AtlasDayButton";
import { VibeVoting } from "./VibeVoting";
import { parseTimeToMinutes, nextAvailableTime } from "@/lib/time";
import { getCurrencySymbol } from "@/lib/currency";

interface ItineraryManagerProps {
  trip: Trip;
  // Switches TripDetail to the Map tab and flies to this activity's pin.
  // Optional — omitted entirely wherever ItineraryManager might render
  // without a sibling map (there's currently only the one usage, but no
  // reason to make this a hard requirement).
  onViewOnMap?: (lat: number, lon: number) => void;
  // The reverse flow — set from a map pin's "Edit" click, scrolls to and
  // briefly highlights that activity's row. highlightNonce bumps on every
  // click (even of the same activity twice in a row) since highlightActivityId
  // alone wouldn't change reference/value the second time.
  highlightActivityId?: string | null;
  highlightNonce?: number;
  // For a restaurant/cafe/hotel, a bare map pin is the wrong destination —
  // the Places tab is where the actual useful info (ratings, address,
  // website) lives. Sightseeing/temple/museum/park/market still go to the
  // map, which is what they're actually well-served by.
  onViewInPlaces?: (category: "food" | "hotels", placeName?: string) => void;
}

// Sortable Item Component
function SortableActivity({
  activity,
  index,
  total,
  onEdit,
  onDelete,
  tripId,
  dayIndex,
  canEdit,
  onViewOnMap,
  isHighlighted,
  onViewInPlaces,
  currency,
}: {
  activity: IItineraryActivity;
  index: number;
  total: number;
  onEdit: () => void;
  onDelete: () => void;
  tripId: string;
  dayIndex: number;
  canEdit: boolean;
  onViewOnMap?: (lat: number, lon: number) => void;
  isHighlighted?: boolean;
  onViewInPlaces?: (category: "food" | "hotels", placeName?: string) => void;
  currency?: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: activity.id,
  });

  // Same fallback field names TripMap.tsx's own marker-placement code
  // already tolerates — activities saved before the addActivitySchema fix
  // (server/schemas/itinerary.schemas.ts) may still carry latitude/
  // longitude instead of lat/lon.
  const viewLat = activity.lat ?? activity.latitude;
  const viewLon = activity.lon ?? activity.lng ?? activity.longitude;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isTravelLeg = activity.type === "travel";

  // Live-reported: every meal/museum/temple/market entry showed a generic
  // "Activity" badge. Root cause: this map was written for a "food" /
  // "sightseeing" / "culture" vocabulary that the actual generator
  // (DraftingAgent.ts's prompt) never produces — it outputs "restaurant",
  // "cafe", "museum", "temple", "market" (see the type enum in
  // FormattingAgent.ts's zTripPlan) — none of which existed here, so every
  // one fell through the `|| "Activity"` fallback below.
  const typeColors: Record<string, string> = {
    travel: "border-[rgb(var(--ink-transit-rgb)/50%)] text-[var(--ink-transit-text)]",
    transport: "border-[rgb(var(--ink-transit-rgb)/50%)] text-[var(--ink-transit-text)]",
    hotel: "border-[rgb(var(--ink-lodging-rgb)/50%)] text-[var(--ink-lodging-text)]",
    food: "border-[rgb(var(--ink-dining-rgb)/50%)] text-[var(--ink-dining-text)]",
    restaurant: "border-[rgb(var(--ink-dining-rgb)/50%)] text-[var(--ink-dining-text)]",
    cafe: "border-[rgb(var(--ink-dining-rgb)/50%)] text-[var(--ink-dining-text)]",
    sightseeing: "border-[rgb(var(--ink-sightseeing-rgb)/50%)] text-[var(--ink-sightseeing-text)]",
    accommodation: "border-[rgb(var(--ink-lodging-rgb)/50%)] text-[var(--ink-lodging-text)]",
    culture: "border-[rgb(var(--ink-culture-rgb)/50%)] text-[var(--ink-culture-text)]",
    museum: "border-[rgb(var(--ink-culture-rgb)/50%)] text-[var(--ink-culture-text)]",
    temple: "border-[rgb(var(--ink-culture-rgb)/50%)] text-[var(--ink-culture-text)]",
    nature: "border-[rgb(var(--ink-nature-rgb)/50%)] text-[var(--ink-nature-text)]",
    nightlife: "border-[rgb(var(--ink-nightlife-rgb)/50%)] text-[var(--ink-nightlife-text)]",
    shopping: "border-[rgb(var(--ink-shopping-rgb)/50%)] text-[var(--ink-shopping-text)]",
    market: "border-[rgb(var(--ink-shopping-rgb)/50%)] text-[var(--ink-shopping-text)]",
    activity: "border-[hsl(var(--muted-foreground))]/50 text-[hsl(var(--muted-foreground))]",
  };
  const typeLabel: Record<string, string> = {
    travel: "Travel",
    transport: "Travel",
    hotel: "Stay",
    food: "Food",
    restaurant: "Food",
    cafe: "Cafe",
    sightseeing: "Sight",
    accommodation: "Stay",
    culture: "Culture",
    museum: "Museum",
    temple: "Temple",
    nature: "Nature",
    nightlife: "Night",
    shopping: "Shop",
    market: "Market",
    activity: "Activity",
  };
  const typeClass = typeColors[activity.type || "activity"] || typeColors.activity;

  return (
    <div
      ref={setNodeRef}
      id={`itinerary-activity-${activity.id}`}
      style={style}
      className={`flex flex-wrap sm:flex-nowrap items-center gap-2 px-3 py-2.5 border-b border-[hsl(var(--border))] last:border-0 transition-colors group ${isHighlighted ? "bg-[rgb(var(--explorer-blue-rgb)/15%)]" : isTravelLeg ? "bg-[rgb(var(--amber-rgb)/5%)]" : "hover:bg-[hsl(var(--muted))]/50"}`}
    >
      {/* Drag handle — viewers can't reorder either */}
      {canEdit && (
        <div
          {...attributes}
          {...listeners}
          data-testid={`drag-activity-${activity.id}`}
          className="shrink-0 text-[hsl(var(--muted-foreground))]/40 cursor-grab active:cursor-grabbing hover:text-[hsl(var(--muted-foreground))] transition-colors"
        >
          <GripVertical className="w-4 h-4" />
        </div>
      )}

      {/* Time badge */}
      {activity.time && (
        <div className="shrink-0 text-[11px] font-mono-data bg-[hsl(var(--muted))] px-2 py-0.5 rounded text-[hsl(var(--muted-foreground))] w-14 text-center">
          {activity.time}
        </div>
      )}

      {/* Main content */}
      <div className="grow shrink basis-full sm:basis-auto min-w-0">
        {/* Live-measured at 375px, THREE times before this landed:
            (1) basis-full on just the title span below was a no-op — the
            squeeze was one level up, on this div.
            (2) flex-wrap on the outer row was ALSO a no-op, for a subtler
            reason confirmed by direct measurement: this div was `flex-1`,
            Tailwind's shorthand for `flex: 1 1 0%` — flex-basis:0%. A
            flex-wrap parent decides whether to wrap based on items'
            HYPOTHETICAL (flex-basis) sizes, not their rendered/content
            size, and 0% never contributes to that sum — so the row's
            other five shrink-0 siblings (drag handle, time badge, vote
            cluster, view-on-map button, edit/delete buttons) never
            summed past the container width for wrapping purposes, no
            wrap ever triggered, and this div was still squeezed to ~15px
            exactly as before. Confirmed via a git-revert-and-remeasure,
            not assumed — the DOM literally reported clientWidth:15
            unchanged after the flex-wrap-only fix shipped and deployed.
            (3) The actual fix: basis-full (flex-basis:100%, a real value
            that DOES count toward the wrap calculation) as separate grow/
            shrink/basis-* longhand utilities instead of the flex-1
            shorthand — mixing a `flex-*` shorthand with a `basis-*`
            longhand risks exactly the silent override/no-op this whole
            saga was about, so the fix avoids that combination entirely,
            not just this one instance of it. At mobile width this div now
            requests the row's FULL width, which the outer row's
            flex-wrap can't satisfy alongside drag+time, so it correctly
            wraps onto its own line — and everything after it (vote/view-
            on-map/edit/delete) wraps to the line after that. sm:basis-auto
            restores the original share-a-line behavor once there's room.
            The title span's own basis-full below is what THEN makes the
            title (not the type/duration/cost pills) take that div's own
            first line, once this outer div actually has real width to
            share. */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {isTravelLeg && (activity.from || activity.to) ? (
            <>
              {activity.from && (
                <span className="text-sm font-medium text-foreground">{activity.from}</span>
              )}
              {activity.from && activity.to && (
                <span className="text-[var(--ink-blue-text)] text-xs">→</span>
              )}
              {activity.to && (
                <span className="text-sm font-medium text-foreground">{activity.to}</span>
              )}
            </>
          ) : (
            <span className="basis-full sm:basis-auto min-w-0 text-sm font-medium text-foreground truncate">
              {activity.title || activity.placeName}
            </span>
          )}
          <span className={`stamp text-[11px] px-1.5 py-0 shrink-0 ${typeClass}`}>
            {typeLabel[activity.type || "activity"] || "Activity"}
          </span>
          {activity.bookingRequired && (
            <span className="stamp text-[11px] px-1.5 py-0 shrink-0 border-[var(--stamp-red)] text-[var(--stamp-red-text)]">
              Booking Req.
            </span>
          )}
          {Number(activity.duration_minutes) > 0 && (
            <span className="text-[11px] font-mono-data text-[hsl(var(--muted-foreground))] shrink-0">
              <Clock className="inline w-2.5 h-2.5 mr-0.5" />
              {activity.duration_minutes}m
            </span>
          )}
          {/* Est. cost — parsed/generated activities (Import My Plan,
              Let AI Plan, Atlas) carry cost/entryFee, but this view never
              showed either; the pre-save preview did (ImportPlanPreview.tsx),
              live-reported as itinerary details feeling less complete after
              confirming the trip. */}
          {/* Number > 0: a 0 cost from the add form rendered a stray "0". */}
          {(Number(activity.cost) > 0 || Number(activity.entryFee) > 0) && (
            <span className="text-[11px] font-mono-data text-[var(--transit-green-text)] shrink-0">
              ~{getCurrencySymbol(currency)}
              {activity.cost || activity.entryFee}
            </span>
          )}
          {/* Live-reported: "local means of commutation" was missing --
              the server already computes this for every activity
              (haversine-distance-based walk/taxi estimate, see
              AiUtilitiesService.ts), it just never reached any UI. */}
          {activity.routeFromPrevious && (
            <span
              className="text-[11px] text-[hsl(var(--muted-foreground))] shrink-0"
              title={`${activity.routeFromPrevious.distance_km} km from the previous stop`}
            >
              <i className="fas fa-route text-[11px] mr-0.5" />
              {activity.routeFromPrevious.mode} · {activity.routeFromPrevious.travel_time_minutes}m
            </span>
          )}
        </div>
        {activity.location && (
          <div className="flex items-center gap-1 text-[11px] text-[hsl(var(--muted-foreground))] mt-0.5 truncate">
            <MapPin className="w-2.5 h-2.5 shrink-0" />
            {activity.location}
          </div>
        )}
      </div>

      {/* Vibe vote — inline, compact */}
      <VibeVoting
        tripId={tripId}
        dayIndex={dayIndex}
        activityId={activity.id}
        initialVotes={activity.votes}
        initialMyVote={(activity as any).myVote}
      />

      {/* View on Map / View in Places — a read action, so shown to
                viewer-role collaborators too (unlike Edit/Delete below). A
                restaurant/cafe/hotel's useful info (ratings, address,
                website) lives in the Places tab, not a bare map pin — only
                sightseeing/temple/museum/park/market/generic activities go
                to the map. */}
      {(() => {
        const type = (activity.type || "").toLowerCase();
        const isFoodOrStay =
          type === "restaurant" || type === "cafe" || type === "accommodation" || type === "hotel";
        if (isFoodOrStay && onViewInPlaces) {
          return (
            <div className="flex items-center shrink-0 [@media(hover:hover)]:opacity-50 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <Button
                onClick={(e) => {
                  e.stopPropagation();
                  onViewInPlaces(
                    type === "accommodation" ? "hotels" : "food",
                    activity.placeName || activity.title,
                  );
                }}
                variant="ghost"
                size="icon"
                data-testid="button-view-in-places"
                className="h-10 w-10 text-[hsl(var(--muted-foreground))] hover:text-[var(--ink-blue-text)]"
                title={
                  type === "accommodation"
                    ? "View in Places (Hotels)"
                    : "View in Places (Restaurants)"
                }
              >
                <MapPin className="w-3.5 h-3.5" />
              </Button>
            </div>
          );
        }
        if (!isFoodOrStay && onViewOnMap && viewLat != null && viewLon != null) {
          return (
            <div className="flex items-center shrink-0 [@media(hover:hover)]:opacity-50 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <Button
                onClick={(e) => {
                  e.stopPropagation();
                  onViewOnMap(viewLat as number, viewLon as number);
                }}
                variant="ghost"
                size="icon"
                data-testid="button-view-on-map"
                className="h-10 w-10 text-[hsl(var(--muted-foreground))] hover:text-[var(--ink-blue-text)]"
                title="View on map"
              >
                <Navigation className="w-3.5 h-3.5" />
              </Button>
            </div>
          );
        }
        return null;
      })()}

      {/* Edit/Delete — viewer-role collaborators can't mutate the
                itinerary (enforced server-side too), so don't show controls
                that would just fail. */}
      {canEdit && (
        <div className="flex items-center shrink-0 [@media(hover:hover)]:opacity-50 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <Button
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            variant="ghost"
            size="icon"
            className="h-10 w-10 text-[hsl(var(--muted-foreground))] hover:text-foreground"
            title="Edit"
            aria-label={`Edit ${activity.title || "activity"}`}
            data-testid={`button-edit-activity-${activity.id}`}
          >
            <Edit2 className="w-3.5 h-3.5" />
          </Button>
          <ConfirmDeleteButton
            onConfirm={onDelete}
            label={`Delete ${activity.title || "activity"}`}
            testId={`button-delete-activity-${activity.id}`}
          />
        </div>
      )}
    </div>
  );
}

export function ItineraryManager({
  trip,
  onViewOnMap,
  highlightActivityId,
  highlightNonce,
  onViewInPlaces,
}: ItineraryManagerProps) {
  const [itinerary, setItinerary] = useState<IItineraryDay[]>((trip.itinerary as any) || []);
  const [dialogOpen, setDialogOpen] = useState(false);
  // "Edit" clicked on a map pin's popup — scroll to and briefly highlight
  // that row so it's obvious which activity got jumped to, mirroring the
  // fly-to+popup TripMap does for the opposite direction (Itinerary -> Map).
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  useEffect(() => {
    if (!highlightActivityId) return;
    const el = document.getElementById(`itinerary-activity-${highlightActivityId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedRowId(highlightActivityId);
    const t = setTimeout(() => setHighlightedRowId(null), 2500);
    return () => clearTimeout(t);
  }, [highlightActivityId, highlightNonce]);
  const [editingActivity, setEditingActivity] = useState<{
    dayIndex: number;
    activity: IItineraryActivity | null;
  } | null>(null);

  // The server already rejects mutations from viewer-role collaborators
  // (403/404), but the Edit/Delete/Add controls were rendered unconditionally
  // regardless of role — a viewer could click Delete, see a (now-fixed) false
  // "Activity deleted" success toast, and have no idea nothing actually
  // happened. Compute it here too so those controls aren't even shown.
  const { user } = useAuthStore();
  const currentUserId = String((user as any)?._id || (user as any)?.id || "");
  const isOwner = String((trip as any).userId) === currentUserId;
  const collaboratorEntry = trip.collaborators?.find((c) => {
    const cId =
      typeof c.userId === "string"
        ? c.userId
        : String((c.userId as any)?._id || (c.userId as any)?.id || "");
    return cId === currentUserId;
  });
  const canEdit = isOwner || collaboratorEntry?.role === "editor";

  /**
   * Validates that the itinerary is chronologically sound and flags overlaps.
   */
  const validateChronology = (
    activities: IItineraryActivity[],
  ): { valid: boolean; errorIndex: number | null; type: "chronology" | "overlap" | null } => {
    for (let i = 0; i < activities.length - 1; i++) {
      const current = activities[i];
      const next = activities[i + 1];

      const currentStart = parseTimeToMinutes(current.time || "09:00 AM");
      const currentEnd = currentStart + (current.duration_minutes || 60);
      const nextStart = parseTimeToMinutes(next.time || "10:00 AM");

      // Chronology Check: Next activity cannot start before current activity starts
      if (nextStart < currentStart) {
        return { valid: false, errorIndex: i + 1, type: "chronology" };
      }

      // Overlap Check: Next activity starts before current activity ends
      if (nextStart < currentEnd) {
        return { valid: false, errorIndex: i + 1, type: "overlap" };
      }
    }
    return { valid: true, errorIndex: null, type: null };
  };
  const { toast } = useToast();

  // Follow the server's itinerary whenever it changes, except while one of
  // our own saves is in flight (an optimistic local change mustn't be
  // flashed back). It used to ignore an incoming itinerary with no
  // activities, so when a collaborator deleted the last activity this
  // screen kept showing it until a reload.
  const mutating = useIsMutating();
  useEffect(() => {
    if (mutating > 0) return;
    if (!trip.itinerary || trip.itinerary.length === 0) {
      setItinerary(
        Array.from({ length: trip.days || 0 }, (_, i) => ({
          dayIndex: i,
          day: i + 1,
          activities: [],
        })),
      );
    } else {
      setItinerary(trip.itinerary as any);
    }
  }, [trip.itinerary, trip.days, trip.id, mutating]);

  // DnD Sensors
  const sensors = useSensors(
    useSensor(MouseSensor),
    useSensor(TouchSensor, {
      // Was 2000ms -- required holding completely still for 2 full seconds
      // before a touch drag registered, effectively breaking reorder on
      // mobile. 250ms is dnd-kit's own recommended default: long enough to
      // distinguish a drag from a scroll/tap, short enough to feel responsive.
      activationConstraint: {
        delay: 250,
        tolerance: 5,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  /**
   * Reorder a day's activities. The moved activities trade time slots: the
   * day keeps the same set of times and each position keeps its slot, so the
   * new order is chronological by construction. Keeping each activity's old
   * time made every reorder fail the chronology check (live-reported:
   * reorder never saved, by drag or keyboard).
   */
  const reorderDay = (dayIndex: number, from: number, to: number) => {
    const dayActivities = itinerary[dayIndex].activities;
    // from -1 (drag of a legacy activity without an id) would move the last item.
    if (from < 0 || to < 0 || to >= dayActivities.length || from === to) return;
    const slots = dayActivities.map((a) => a.time);
    let moved = arrayMove(dayActivities, from, to);
    if (slots.every(Boolean)) moved = moved.map((a, i) => ({ ...a, time: slots[i] }));

    // Durations travel with their activity, so a long one can now run into
    // the next slot. That's the traveler's call to adjust — warn, don't block.
    const validation = validateChronology(moved);
    if (!validation.valid && validation.errorIndex !== null) {
      toast({
        title: "Times overlap",
        description: `"${moved[validation.errorIndex].title}" starts before the previous activity ends — adjust a time if needed.`,
      });
    }
    const updated = itinerary.map((d, idx) =>
      idx === dayIndex ? { ...d, activities: moved } : d,
    ) as IItineraryDay[];
    setItinerary(updated);
    saveItinerary(updated);
  };

  const handleDragEnd = (event: DragEndEvent, dayIndex: number) => {
    const { active, over } = event;
    if (!active || !over || active.id === over.id) return;
    const dayActivities = itinerary[dayIndex].activities;
    reorderDay(
      dayIndex,
      dayActivities.findIndex((item) => item.id === active.id),
      dayActivities.findIndex((item) => item.id === over.id),
    );
  };

  const handleEditActivity = (dayIndex: number, actIndex: number) => {
    const activity = itinerary[dayIndex].activities[actIndex];
    setEditingActivity({ dayIndex, activity });
    setDialogOpen(true);
  };

  // New activities are appended to the day, so start them when the day's
  // last activity ends — a fixed 09:00 put them last in the list but first
  // in time, which then broke reordering (live-reported).
  const nextFreeTime = (dayIndex: number) =>
    nextAvailableTime((itinerary[dayIndex]?.activities ?? []).filter((a) => a.time));

  const handleAddActivity = (dayIndex: number) => {
    setEditingActivity({ dayIndex, activity: null });
    setDialogOpen(true);
  };

  const handleDeleteActivity = (dayIndex: number, actIndex: number) => {
    const activity = itinerary[dayIndex].activities[actIndex];
    deleteActivityMutation.mutate({ dayIndex, activityId: activity.id });
  };

  // apiRequest() is a raw fetch wrapper — it does NOT throw on a non-2xx
  // response. Every mutation below used to call response.json() straight
  // through and treat whatever came back as success data, including a
  // 403/404 permission-denied body from the server (e.g. a viewer-role
  // collaborator hitting the editor-only itinerary routes) — the mutation
  // still ran onSuccess and showed a false "Activity updated"/"deleted"
  // toast even though nothing actually changed. Throw on !response.ok so
  // onError fires with the real reason instead.
  async function parseOrThrow(response: Response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || `Request failed (${response.status})`);
    }
    return data;
  }

  // Add Activity Mutation
  const addActivityMutation = useMutation({
    mutationFn: async ({ dayIndex, activity }: { dayIndex: number; activity: any }) => {
      const response = await apiRequest("POST", `/api/v1/trips/${trip.id}/itinerary/activity`, {
        dayIndex,
        activity,
      });
      return parseOrThrow(response);
    },
    onSuccess: (data) => {
      setItinerary(data.itinerary);
      useTripStore.getState().fetchTrip(trip.id!);
      toast({ title: "Activity added", description: "Activity has been added to your itinerary." });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error?.message || "Failed to add activity.",
        variant: "destructive",
      });
    },
  });

  // Update Activity Mutation
  const updateActivityMutation = useMutation({
    mutationFn: async ({
      dayIndex,
      activityId,
      updates,
    }: {
      dayIndex: number;
      activityId: string;
      updates: any;
    }) => {
      const response = await apiRequest(
        "PUT",
        `/api/v1/trips/${trip.id}/itinerary/activity/${activityId}`,
        {
          dayIndex,
          data: updates,
        },
      );
      return parseOrThrow(response);
    },
    onSuccess: (data) => {
      setItinerary(data.itinerary);
      useTripStore.getState().fetchTrip(trip.id!);
      toast({ title: "Activity updated", description: "Activity has been updated." });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error?.message || "Failed to update activity.",
        variant: "destructive",
      });
    },
  });

  // Delete Activity Mutation
  const deleteActivityMutation = useMutation({
    mutationFn: async ({ dayIndex, activityId }: { dayIndex: number; activityId: string }) => {
      const response = await apiRequest(
        "DELETE",
        `/api/v1/trips/${trip.id}/itinerary/activity/${activityId}`,
        { dayIndex },
      );
      return parseOrThrow(response);
    },
    onSuccess: (data) => {
      setItinerary(data.itinerary);
      useTripStore.getState().fetchTrip(trip.id!);
      toast({
        title: "Activity deleted",
        description: "Activity has been removed from your itinerary.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error?.message || "Failed to delete activity.",
        variant: "destructive",
      });
    },
  });

  const handleSaveActivity = (activity: any) => {
    if (!editingActivity) return;

    if (editingActivity.activity) {
      // Edit mode
      updateActivityMutation.mutate({
        dayIndex: editingActivity.dayIndex,
        activityId: editingActivity.activity.id,
        updates: activity,
      });
    } else {
      // Add mode
      addActivityMutation.mutate({
        dayIndex: editingActivity.dayIndex,
        activity,
      });
    }
  };

  const saveItinerary = async (updated: IItineraryDay[]) => {
    try {
      const response = await apiRequest("PUT", `/api/v1/trips/${trip.id}/itinerary/reorder`, {
        itinerary: updated,
        // Times as loaded from the server, so a collaborator's time change
        // made meanwhile is refused (409) rather than overwritten.
        baseTimes: Object.fromEntries(
          (trip.itinerary || []).flatMap((d: any) =>
            (d?.activities || []).filter((a: any) => a?.id).map((a: any) => [a.id, a.time ?? null]),
          ),
        ),
      });
      // Adopt the saved trip right away, so a quick second move carries the
      // new version instead of tripping a false conflict.
      const saved = await parseOrThrow(response);
      if (saved?.updatedAt) useTripStore.getState().setCurrentTrip(saved);
      else useTripStore.getState().fetchTrip(trip.id!);
    } catch (e: any) {
      console.error("Failed to save itinerary", e);
      // Re-sync from the server — the drag-and-drop already reordered
      // the local state optimistically, so on failure (e.g. a
      // viewer-role collaborator whose reorder was rejected) it has to
      // be pulled back to what's actually saved, not left showing an
      // order that was never persisted.
      useTripStore.getState().fetchTrip(trip.id!);
      toast({
        title: "Error",
        description: e?.message || "Failed to save the reordered itinerary.",
        variant: "destructive",
      });
    }
  };

  // If no days and no itinerary, show message. But usually trip.days is at least 1.
  if (!itinerary || itinerary.length === 0) {
    if (trip.days > 0) {
      // Should be handled by useEffect above, but safe fallback
      const emptyItinerary: IItineraryDay[] = [];
      for (let i = 0; i < trip.days; i++) {
        emptyItinerary.push({ dayIndex: i, day: i + 1, activities: [] });
      }
      setItinerary(emptyItinerary);
      return null; // Next render will show cards
    }
    return (
      <div className="text-muted-foreground text-center pt-8 pb-8 bg-secondary/20 rounded-xl border border-dashed border-border">
        No itinerary generated yet.
      </div>
    );
  }

  const tripStartDate = (trip as any).startDate ? new Date((trip as any).startDate) : null;

  const getDayLabel = (dayIdx: number, day: IItineraryDay): string => {
    // Use the day's own date if present
    if (day.date) {
      const d = new Date(day.date);
      if (!isNaN(d.getTime())) {
        return d.toLocaleDateString("en-IN", { month: "short", day: "numeric", weekday: "short" });
      }
    }
    // Compute from trip startDate
    if (tripStartDate) {
      const d = new Date(tripStartDate);
      d.setDate(d.getDate() + dayIdx);
      return d.toLocaleDateString("en-IN", { month: "short", day: "numeric", weekday: "short" });
    }
    return "";
  };

  return (
    <div className="space-y-6">
      {itinerary.map((day, dayIdx) => {
        const dateLabel = getDayLabel(dayIdx, day);
        return (
          <div
            key={dayIdx}
            className="bg-[hsl(var(--card))] rounded-xl border border-[hsl(var(--border))] mb-4 overflow-hidden"
          >
            {/* Each piece stays on one line and the header wraps between them;
                at 390px "Day / 1" and the date stamp were splitting mid-word. */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-[hsl(var(--muted))]/50 perforated-edge">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h3 className="font-display font-bold text-foreground tracking-tight whitespace-nowrap">
                  Day {day.day || dayIdx + 1}
                </h3>
                {dateLabel && (
                  <span className="stamp text-[11px] text-[var(--ink-blue-text)] whitespace-nowrap">
                    {dateLabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono-data text-[hsl(var(--muted-foreground))] bg-[hsl(var(--muted))] px-2 py-1 rounded-full whitespace-nowrap">
                  {day.activities.length} {day.activities.length === 1 ? "activity" : "activities"}
                </span>
                {canEdit && (
                  <Button
                    onClick={() => handleAddActivity(dayIdx)}
                    data-testid={`button-add-activity-${dayIdx}`}
                    aria-label={`Add activity to day ${day.day || dayIdx + 1}`}
                    size="sm"
                    className="bg-[var(--amber)] hover:bg-[var(--airbnb-primary-active)] text-white flex items-center gap-1 rounded-lg text-xs font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Add Activity</span>
                  </Button>
                )}
              </div>
            </div>

            {day.reasoning && (
              <div className="px-4 py-1.5 text-xs text-[hsl(var(--muted-foreground))] border-b border-[hsl(var(--border))]/50 bg-[hsl(var(--muted))]/20 italic">
                <span className="font-semibold not-italic text-[var(--ink-blue-text)] mr-1">
                  Intent:
                </span>
                {day.reasoning}
              </div>
            )}

            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={(e) => handleDragEnd(e, dayIdx)}
            >
              <SortableContext
                items={day.activities.map((a) => a.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="flex flex-col">
                  {day.activities.map((activity, actIdx) => (
                    <SortableActivity
                      key={activity.id || `temp-${actIdx}`}
                      activity={activity}
                      index={actIdx}
                      total={day.activities.length}
                      onEdit={() => handleEditActivity(dayIdx, actIdx)}
                      onDelete={() => handleDeleteActivity(dayIdx, actIdx)}
                      canEdit={canEdit}
                      tripId={String(trip.id)}
                      dayIndex={dayIdx}
                      onViewOnMap={onViewOnMap}
                      isHighlighted={highlightedRowId === activity.id}
                      onViewInPlaces={onViewInPlaces}
                      currency={trip.currency}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>

            <div className="mt-4">
              {/* Atlas Day Optimization + AI Metadata */}
              {canEdit && (
                <AtlasDayButton
                  dayIndex={dayIdx}
                  destination={trip.destination}
                  activities={
                    (day.activities || []).map((a) => ({
                      id: String(a.id),
                      time: a.time || "",
                      placeName: a.title || a.placeName || "",
                      location: a.location || "",
                      type: a.type || "activity",
                      lat: "lat" in a ? Number(a.lat) : 0,
                      lon: "lon" in (a as any) ? Number((a as any).lon) : 0,
                    })) as any[]
                  }
                  tripId={String(trip.id)}
                />
              )}
              {(day.confidenceScore || day.reasoning) && (
                <div className="px-4 pb-4 flex flex-col gap-2">
                  {day.confidenceScore && (
                    <div className="flex items-center gap-2">
                      <ModelConfidenceBadge
                        confidence={
                          day.confidenceScore === "high"
                            ? "High"
                            : day.confidenceScore === "medium"
                              ? "Medium"
                              : "Low"
                        }
                      />
                    </div>
                  )}
                  {day.reasoning && (
                    <AIReasoningPanel
                      reasoning={day.reasoning}
                      dayIndex={dayIdx}
                      confidence={
                        day.confidenceScore === "high"
                          ? "High"
                          : day.confidenceScore === "medium"
                            ? "Medium"
                            : "Low"
                      }
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}

      <ActivityFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        activity={editingActivity?.activity}
        dayIndex={editingActivity?.dayIndex || 0}
        defaultTime={nextFreeTime(editingActivity?.dayIndex || 0)}
        onSave={handleSaveActivity}
        currency={trip.currency}
        destination={trip.destination}
      />
    </div>
  );
}
