import { useState, useEffect, useMemo } from "react";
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
import { Empty } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { DietCheck } from "@/components/DietCheck";
import { isOtherPlace, type stopAt } from "@shared/dietCheck";
import { isStay, stopLabel } from "@/lib/stopType";
import { DAY_TRIP_KM, taxiMinutes } from "@shared/realPlaces";
import { Edit2, GripVertical, MapPin, MoreHorizontal } from "lucide-react";
import { cityDays, cityLine, placeOn } from "@shared/places";
import { DayName, SpotTime, placeLine, sortByTime } from "@/components/room/RoomParts";
import { apiRequest } from "@/lib/queryClient";
import { ActivityFormDialog } from "./ActivityFormDialog";
import { useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useTripStore, useAuthStore } from "@/store";
import { AtlasDayButton } from "./AtlasDayButton";
import { VibeVoting } from "./VibeVoting";
import { isClosed, isOut, stillIn } from "@/lib/votes";
import { parseTimeToMinutes, nextAvailableTime } from "@/lib/time";
import { useTripFx } from "@/hooks/useTripFx";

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
  /** The spot to vote on next: marked until it has a vote. */
  litId?: string | null;
  onVoted?: (activityId: string) => void;
  // For a restaurant/cafe/hotel, a bare map pin is the wrong destination —
  // the Places tab is where the actual useful info (ratings, address,
  // website) lives. Sightseeing/temple/museum/park/market still go to the
  // map, which is what they're actually well-served by.
  onViewInPlaces?: (category: "food" | "hotels", placeName?: string, dayIndex?: number) => void;
  /** Nobody else on the trip, so there is nothing to vote on. */
  solo?: boolean;
}

/** Counts a saved vote on this page. The live update only goes to everyone else. */
function showSavedVote(saved: any) {
  const { currentTrip, setCurrentTrip } = useTripStore.getState();
  if (!currentTrip) return;
  setCurrentTrip({
    ...currentTrip,
    itinerary: currentTrip.itinerary.map((d) => ({
      ...d,
      activities: d.activities.map((a: any) =>
        a.id === saved.id
          ? { ...a, votes: saved.votes, vibeSignals: saved.vibeSignals, myVote: saved.myVote }
          : a,
      ),
    })),
  });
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
  money,
  solo,
  onVoted,
  out,
  closed,
  going,
  destination,
  onReplace,
  onFine,
  saving,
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
  onViewInPlaces?: (category: "food" | "hotels", placeName?: string, dayIndex?: number) => void;
  money: (amount: number) => string;
  solo?: boolean;
  onVoted?: (activityId: string) => void;
  out?: boolean;
  closed?: boolean;
  going?: number;
  destination?: string;
  onReplace: (stop: ReturnType<typeof stopAt>) => void;
  onFine: () => void;
  saving?: boolean;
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

  const [toolsOpen, setToolsOpen] = useState(false);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const isTravelLeg = activity.type === "travel";
  const type = (activity.type || "activity").toLowerCase();
  const title =
    isTravelLeg && (activity.from || activity.to)
      ? [activity.from, activity.to].filter(Boolean).join(" to ")
      : activity.title || activity.placeName;
  const stay = isStay(type, title);
  const isFoodOrStay = stay || ["restaurant", "cafe"].includes(type);
  const place = placeLine({ title, placeName: activity.location || activity.placeName });
  const cost = Number(activity.cost) || Number(activity.entryFee);
  // Trips drafted before 25 December 2026 can hold made-up legs, from "Hotel" or to
  // and from "Restaurant". Those have no real places at their ends, so skip them.
  const leg = activity.routeFromPrevious;
  const route = leg && !/^(hotel|restaurant)$/i.test(leg.from) && leg.to !== "Restaurant" && leg;
  // Worked out from the distance, so trips saved with the old, slower estimate read right too.
  const byTaxi = route && route.mode === "taxi" && route.distance_km > 0;
  const minutes = byTaxi ? taxiMinutes(route.distance_km) : route && route.travel_time_minutes;
  // Further than any day trip: one of the two was put in the wrong place.
  const lostLeg =
    route &&
    /\b(taxi|cab|car)\b/i.test(route.mode) &&
    (route.distance_km > 0
      ? route.distance_km > DAY_TRIP_KM
      : route.travel_time_minutes > taxiMinutes(DAY_TRIP_KM));
  const facts = [
    stopLabel(type, title),
    Number(activity.duration_minutes) > 0 && `${activity.duration_minutes} min`,
    cost > 0
      ? `about ${money(cost)}`
      : /^(food|restaurant|cafe|bar)$/.test(type) && "price not known",
    activity.bookingRequired && "book ahead",
    lostLeg && "far from the last stop, check this place",
    route &&
      !lostLeg &&
      `about ${minutes} min by ${route.mode} from the last stop`.replace("by walk", "on foot"),
  ].filter(Boolean);

  const more = (
    <button
      type="button"
      className="btn btn-icon"
      aria-expanded={toolsOpen}
      aria-label={`More for ${title}`}
      onClick={() => setToolsOpen(!toolsOpen)}
      data-testid={`button-spot-tools-${activity.id}`}
    >
      <MoreHorizontal aria-hidden />
    </button>
  );

  return (
    <li
      ref={setNodeRef}
      id={`spot-${activity.id}`}
      style={style}
      className={`spot spot-vote${isHighlighted ? " spot-lit" : ""}`}
    >
      <SpotTime time={activity.time} />
      <div className="min-w-0">
        <h3>{title}</h3>
        <p className="spot-facts">
          {place && `${place}. `}
          {facts.join(", ")}
        </p>
        <DietCheck
          stop={activity}
          destination={destination}
          onReplace={canEdit ? onReplace : undefined}
          onFine={onFine}
          busy={saving}
        />
      </div>

      {solo ? (
        <div className="spot-more no-print">{more}</div>
      ) : (
        <VibeVoting
          tripId={tripId}
          dayIndex={dayIndex}
          activityId={activity.id}
          title={title}
          initialVotes={activity.votes}
          initialMyVote={(activity as any).myVote}
          signals={(activity as any).vibeSignals}
          out={out}
          closed={closed}
          going={going}
          onVoted={(saved) => {
            showSavedVote(saved);
            onVoted?.(activity.id);
          }}
        >
          {more}
        </VibeVoting>
      )}

      {toolsOpen && (
        <div className="spot-tools no-print">
          {/* Food and stays have ratings and addresses in Places; the rest go to the map. */}
          {isFoodOrStay && onViewInPlaces ? (
            <Button
              onClick={() =>
                onViewInPlaces(
                  stay ? "hotels" : "food",
                  activity.placeName || activity.title,
                  dayIndex,
                )
              }
              variant="ghost"
              size="sm"
              data-testid="button-view-in-places"
            >
              <MapPin aria-hidden />
              Look up
            </Button>
          ) : (
            onViewOnMap &&
            viewLat != null &&
            viewLon != null && (
              <Button
                onClick={() => onViewOnMap(viewLat as number, viewLon as number)}
                variant="ghost"
                size="sm"
                data-testid="button-view-on-map"
              >
                <MapPin aria-hidden />
                Map
              </Button>
            )
          )}
          {/* The server rejects changes from viewers, so they don't see these. */}
          {canEdit && (
            <>
              <Button
                onClick={onEdit}
                variant="ghost"
                size="sm"
                data-testid={`button-edit-activity-${activity.id}`}
              >
                <Edit2 aria-hidden />
                Edit
              </Button>
              <ConfirmDeleteButton
                onConfirm={onDelete}
                label={`Delete ${activity.title || "activity"}`}
                testId={`button-delete-activity-${activity.id}`}
                text="Delete"
              />
              <button
                type="button"
                {...attributes}
                {...listeners}
                aria-label={`Move ${title}`}
                title="Drag to reorder"
                data-testid={`drag-activity-${activity.id}`}
                className="btn btn-ghost btn-sm cursor-grab active:cursor-grabbing"
              >
                <GripVertical aria-hidden />
                Move
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function ItineraryManager({
  trip,
  onViewOnMap,
  highlightActivityId,
  highlightNonce,
  litId,
  onVoted,
  onViewInPlaces,
  solo,
}: ItineraryManagerProps) {
  const fx = useTripFx(trip.destination, trip.currency);
  const [saved, setItinerary] = useState<IItineraryDay[]>((trip.itinerary as any) || []);
  // In visiting order, like the map's numbers and every other list of these stops.
  const itinerary = useMemo(
    () => saved.map((d) => ({ ...d, activities: sortByTime(d.activities) })) as IItineraryDay[],
    [saved],
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  // "Edit" clicked on a map pin's popup — scroll to and briefly highlight
  // that row so it's obvious which activity got jumped to, mirroring the
  // fly-to+popup TripMap does for the opposite direction (Itinerary -> Map).
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  useEffect(() => {
    if (!highlightActivityId) return;
    const el = document.getElementById(`spot-${highlightActivityId}`);
    el?.scrollIntoView({ block: "center" });
    setHighlightedRowId(highlightActivityId);
    const t = setTimeout(() => setHighlightedRowId(null), 2500);
    return () => clearTimeout(t);
  }, [highlightActivityId, highlightNonce]);
  const [editingActivity, setEditingActivity] = useState<{
    dayIndex: number;
    /** The cities when the form opened: its day number is from then. */
    cities: string;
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
  const out = isOut(trip, currentUserId);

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
    // Only stops with a time have a slot to trade; the rest come last, in any order.
    const slots = dayActivities.flatMap((a) => (a.time ? [a.time] : []));
    let slot = 0;
    const moved = sortByTime(
      arrayMove(dayActivities, from, to).map((a) =>
        a.time ? { ...a, time: slots[slot++] } : a,
      ) as IItineraryActivity[],
    );
    if (moved.every((a, i) => a.id === dayActivities[i].id)) {
      toast({
        title: "Stops with no time stay last",
        description: "Give it a time to put it earlier in the day.",
      });
      return;
    }

    // Durations travel with their activity, so a long one can now run into
    // the next slot. That's the traveler's call to adjust — warn, don't block.
    const validation = validateChronology(moved);
    if (!validation.valid && validation.errorIndex !== null) {
      toast({
        title: "Times overlap",
        description: `"${moved[validation.errorIndex].title}" starts before the previous activity ends. Adjust a time if needed.`,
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
    setEditingActivity({ dayIndex, activity, cities: cityDays(trip) });
    setDialogOpen(true);
  };

  // New activities are appended to the day, so start them when the day's
  // last activity ends — a fixed 09:00 put them last in the list but first
  // in time, which then broke reordering (live-reported).
  const nextFreeTime = (dayIndex: number) =>
    nextAvailableTime((itinerary[dayIndex]?.activities ?? []).filter((a) => a.time));

  const handleAddActivity = (dayIndex: number) => {
    setEditingActivity({ dayIndex, activity: null, cities: cityDays(trip) });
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
        cities: editingActivity?.cities,
      });
      return parseOrThrow(response);
    },
    onSuccess: (data) => {
      setItinerary(data.itinerary);
      useTripStore.getState().fetchTrip(trip.id!);
      toast({ title: "Stop added" });
    },
    onError: (error: any) => {
      toast({
        title: "Stop not added",
        description: error?.message || "Try again in a moment.",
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
      toDayIndex,
      replace,
    }: {
      dayIndex: number;
      activityId: string;
      updates: any;
      toDayIndex?: number;
      replace?: boolean;
    }) => {
      const response = await apiRequest(
        "PUT",
        `/api/v1/trips/${trip.id}/itinerary/activity/${activityId}`,
        {
          dayIndex,
          data: updates,
          toDayIndex,
          replace,
          // The form's day numbers are from when it opened.
          cities: (dialogOpen && editingActivity?.cities) || cityDays(trip) || undefined,
        },
      );
      return parseOrThrow(response);
    },
    onSuccess: (data) => {
      setItinerary(data.itinerary);
      useTripStore.getState().fetchTrip(trip.id!);
      toast({ title: "Stop saved" });
    },
    onError: (error: any) => {
      toast({
        title: "Stop not saved",
        description: error?.message || "Try again in a moment.",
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
      toast({ title: "Stop deleted" });
    },
    onError: (error: any) => {
      toast({
        title: "Stop not deleted",
        description: error?.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  // The form stays open, with what was typed, until this succeeds.
  const handleSaveActivity = async (activity: any, toDayIndex?: number) => {
    if (!editingActivity) return;

    if (editingActivity.activity) {
      // Edit mode
      await updateActivityMutation.mutateAsync({
        dayIndex: editingActivity.dayIndex,
        activityId: editingActivity.activity.id,
        // Somewhere else now, so the old place's food warning goes.
        updates:
          editingActivity.activity.dietCheck?.length &&
          isOtherPlace(editingActivity.activity, { ...editingActivity.activity, ...activity })
            ? { ...activity, dietCheck: [] }
            : activity,
        toDayIndex,
      });
    } else {
      // Add mode
      await addActivityMutation.mutateAsync({
        dayIndex: editingActivity.dayIndex,
        activity,
      });
    }
  };

  const saveItinerary = async (updated: IItineraryDay[]) => {
    try {
      const response = await apiRequest("PUT", `/api/v1/trips/${trip.id}/itinerary/reorder`, {
        itinerary: updated,
        cities: cityDays(trip),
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
        title: "New order not saved",
        description: e?.message || "Try again in a moment.",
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
      <Empty trail title="No plan yet" testId="plan-no-days">
        A plan needs days first. Add your dates in Edit trip details.
      </Empty>
    );
  }

  const tripStartDate = (trip as any).startDate ? new Date((trip as any).startDate) : null;

  const getDayLabel = (dayIdx: number, day: IItineraryDay): string => {
    // Use the day's own date if present
    if (day.date) {
      const d = new Date(day.date);
      if (!isNaN(d.getTime())) {
        return d.toLocaleDateString("en-IN", { month: "long", day: "numeric", weekday: "long" });
      }
    }
    // Compute from trip startDate
    if (tripStartDate) {
      const d = new Date(tripStartDate);
      d.setDate(d.getDate() + dayIdx);
      return d.toLocaleDateString("en-IN", { month: "long", day: "numeric", weekday: "long" });
    }
    return "";
  };

  const blank = itinerary.every((d) => d.activities.length === 0);

  return (
    <div>
      {blank && (
        <Empty
          trail
          title="Nothing planned yet"
          testId="plan-empty"
          action={
            canEdit && (
              <Button onClick={() => handleAddActivity(0)} data-testid="button-first-stop">
                Add the first stop
              </Button>
            )
          }
        >
          {canEdit
            ? solo
              ? "Your days are ready. Put one place in and build from there."
              : "Your days are ready. Put one place in and everyone can vote on it."
            : "Stops show up here as soon as someone adds one."}
        </Empty>
      )}
      {itinerary.map((day, dayIdx) => {
        const n = day.day || dayIdx + 1;
        return (
          <section key={dayIdx} className="plan-day" id={`day-${n}`} data-day={dayIdx}>
            <header>
              <DayName n={n} day={day} city={cityLine(trip, dayIdx)} />
              <p className="plan-date">{getDayLabel(dayIdx, day)}</p>
            </header>
            {day.activities.length === 0 && !blank && (
              <p className="plan-empty">
                Nothing planned yet.
                {canEdit &&
                  (solo
                    ? " Add the first stop."
                    : " Add the first stop and let everyone vote on it.")}
              </p>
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
                <ol>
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
                      isHighlighted={highlightedRowId === activity.id || litId === activity.id}
                      onVoted={onVoted}
                      out={out}
                      closed={isClosed(trip)}
                      going={stillIn(trip)}
                      onViewInPlaces={onViewInPlaces}
                      money={fx.both}
                      solo={solo}
                      destination={placeOn(trip, dayIdx).name}
                      onReplace={(updates) =>
                        updateActivityMutation.mutate({
                          dayIndex: dayIdx,
                          activityId: activity.id,
                          updates,
                          replace: true,
                        })
                      }
                      onFine={() =>
                        updateActivityMutation.mutate({
                          dayIndex: dayIdx,
                          activityId: activity.id,
                          updates: { dietCheck: [] },
                        })
                      }
                      saving={updateActivityMutation.isPending}
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>

            <div className="day-foot no-print">
              {canEdit && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleAddActivity(dayIdx)}
                  data-testid={`button-add-activity-${dayIdx}`}
                  aria-label={`Add a stop to day ${n}`}
                >
                  Add a stop
                </Button>
              )}
              {canEdit && day.activities.length > 0 && (
                <AtlasDayButton
                  dayIndex={dayIdx}
                  destination={placeOn(trip, dayIdx).name}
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
            </div>
          </section>
        );
      })}

      <ActivityFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        activity={editingActivity?.activity}
        dayIndex={editingActivity?.dayIndex || 0}
        defaultTime={nextFreeTime(editingActivity?.dayIndex || 0)}
        dayCount={itinerary.length}
        onSave={handleSaveActivity}
        currency={trip.currency}
        destination={placeOn(trip, editingActivity?.dayIndex || 0).name}
      />
    </div>
  );
}
