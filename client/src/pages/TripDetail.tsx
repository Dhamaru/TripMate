import { normalizeCurrency } from "@shared/currency";
import { useState, useEffect, useRef, useMemo, lazy, Suspense } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
// Map (Leaflet) and budget load only when their tab is opened.
const TripMap = lazy(
  part(() => import("@/components/TripMap").then((m) => ({ default: m.TripMap }))),
);
const BudgetTracker = lazy(
  part(() =>
    import("@/components/budget/BudgetTracker").then((m) => ({ default: m.BudgetTracker })),
  ),
);
import { ItineraryManager } from "@/components/itinerary/ItineraryManager";
import { CollaboratorManager } from "@/components/collaboration/CollaboratorManager";
import { RecapPanel } from "@/components/journal/RecapPanel";
import { usePresence } from "@/hooks/usePresence";
import { Tips } from "@/components/trip/Tips";
import { TripStatusBadge } from "@/components/trip/TripStatusBadge";
import { part } from "@/lib/appUpdate";
import { needsPhoto, useTripPhoto } from "@/lib/tripPhoto";
import { BeforeYouGo } from "@/components/trip/BeforeYouGo";
import { weatherSource } from "@/hooks/usePlaceFacts";
import { notIncluded, tripMoney } from "@shared/tripMoney";
import { TRIP_STYLES, tripStyleName } from "@shared/tripStyles";
import { fetchWeather, keptSince } from "@/lib/weather";
import { CitiesDialog } from "@/components/trip/CitiesDialog";
import {
  cityDays,
  cityNames,
  cityToday,
  hasCities,
  placeOn,
  routeLine,
  sameCity,
  short,
} from "@shared/places";
import { GuestRoomView } from "@/components/trip/GuestRoomView";
import { NotifyPrompt } from "@/components/trip/NotifyPrompt";
import { useSocket } from "@/hooks/useSocket";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, Failed, Still } from "@/components/page/PageParts";
import { DayStrip, TripBrief, VotePrompt, topThree } from "@/components/room/Overview";
import { MyStatus, OutNote } from "@/components/room/MyStatus";
import { Crew, sortByTime, tripDates } from "@/components/room/RoomParts";
import { ScrollHero, useScrolledPast } from "@/components/room/ScrollHero";
import { asVote, isClosed, isOut, tally } from "@/lib/votes";
import { useCrew } from "@/hooks/useCrew";
import { useSpotFocus } from "@/hooks/useSpotFocus";
import { useWidth } from "@/hooks/useWidth";
import { useLanding } from "@/hooks/useLanding";
import { Skipped, Voting } from "@/components/room/Voting";
import { ArrowLeft, MoreHorizontal } from "lucide-react";
import { parseTimeToMinutes } from "@/lib/time";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { DownloadMap } from "@/components/maps/DownloadMap";
import { apiRequest, apiRequestJson, invalidateTrips } from "@/lib/queryClient";
import { haversineMeters } from "@/lib/geo";
import { z } from "zod";
import { logInfo, logError } from "@/lib/logger";
import { isUnauthorizedError } from "@/lib/authUtils";
import { Link, useParams, useLocation, useSearch } from "wouter";
import { useAuthStore, useTripStore, useAgentStore } from "@/store";
import type { Trip, JournalEntry } from "@/types/api.types";
import { useTripFx } from "@/hooks/useTripFx";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

// Throws on a failed search (rate-limited, upstream error) so the empty-state can tell "search failed" from a genuine zero-result search.
async function fetchPlaces(q: string) {
  const r = await apiRequest(
    "GET",
    `/api/v1/places/search?query=${encodeURIComponent(q)}&pageSize=10`,
  );
  if (!r.ok) throw new Error(`places search failed: ${r.status}`);
  const j = await r.json();
  return Array.isArray(j?.items) ? j.items : [];
}

// null takes a date off the trip.
type TripChanges = Omit<Partial<Trip>, "startDate" | "endDate"> &
  Partial<Record<"startDate" | "endDate", string | null>>;

type PlaceKind = "hotels" | "food" | "sights";
/** Room for three readable columns, in rem. With less, the Places buttons are tabs. */
const THREE_COLUMNS = 43;
/** From far down a long plan, the place asked for can start off screen. */
const bringIntoView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: "nearest" });

export default function TripDetail() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  // For the socket handler below without re-subscribing on every render.
  const navigateRef = useRef(setLocation);
  navigateRef.current = setLocation;
  // Stay in the trip's live room for the whole visit; after a reconnect,
  // refetch whatever changed while the connection was down.
  const { members: presenceMembers } = usePresence(id || "", () => {
    if (id) useTripStore.getState().fetchTrip(id);
  });
  const { user, isLoading: authLoading, isAuthenticated } = useAuthStore();
  const {
    currentTrip: trip,
    fetchTrip,
    setCurrentTrip,
    isLoading: tripLoading,
    error,
    errorStatus,
  } = useTripStore();
  // UX-audit finding: this header rendered Edit/Delete unconditionally —
  // the server correctly rejects a viewer's attempt (and ItineraryManager
  // already gates its own controls this way), but a viewer-role
  // collaborator would still SEE a red Delete button on someone else's
  // trip, which reads as broken/untrustworthy even though it's blocked.
  const currentUserId = String((user as any)?._id || (user as any)?.id || "");
  const isOwner = !!trip && String((trip as any).userId) === currentUserId;
  const collaboratorEntry = trip?.collaborators?.find((c: any) => {
    const cId =
      typeof c.userId === "string" ? c.userId : String(c.userId?._id || c.userId?.id || "");
    return cId === currentUserId;
  });
  const canEditTrip = isOwner || collaboratorEntry?.role === "editor";
  const isRoomGuest = Boolean((user as any)?.isRoomGuest);
  const isInviteViewer = isRoomGuest || (trip as any)?.myRole === "viewer";
  const fx = useTripFx(isInviteViewer ? "" : (trip?.destination ?? ""), trip?.currency);
  const people = useCrew(
    id || "",
    {
      id: currentUserId,
      name: user?.firstName || "You",
      here: true,
      out: isOut(trip, currentUserId),
      isOwner,
      host: trip?.organiserName,
    },
    presenceMembers,
  );
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  // Share link — UX-audit finding: shareTrip/getPublicTrip were fully
  // built and hardened server-side with zero client entry point. Owner
  // only, matching the server (shareTrip scopes to { _id, userId }).
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [statusGone, status] = useScrolledPast();
  const [tabsStuck, tabsTop] = useScrolledPast();
  const spotFocus = useSpotFocus(
    (Array.isArray(trip?.itinerary) ? trip.itinerary : []).flatMap((d, i) =>
      sortByTime((d.activities || []) as any[])
        .filter((a) => a.id)
        .map((a) => ({
          id: String(a.id),
          title: a.title || a.placeName,
          day: d.day || i + 1,
          dayIndex: i,
          voted: asVote(a.myVote) !== 0,
        })),
    ),
  );
  // Friends who only vote have their own page, which does this itself.
  useLanding(
    !!trip && String(trip.id) === id && !isInviteViewer && !isClosed(trip),
    spotFocus.next,
  );
  const { toast, dismiss } = useToast();
  const activeToastId = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const socketRef = useSocket();
  const { setContext, toggleChat, sendMessage, isChatOpen } = useAgentStore();

  useEffect(() => {
    if (id) {
      setContext({ currentTripId: id });
    }
    return () => setContext({ currentTripId: undefined });
  }, [id, setContext]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !id) return;

    socket.on(
      "trip-mutation",
      (mutation: { type: string; data?: any; actorId?: string; silent?: boolean }) => {
        if (mutation.type === "trip-deleted") {
          toast({ title: "Trip deleted", description: "The owner deleted this trip." });
          navigateRef.current("/app/trips");
          return;
        }
        // Invalidate relevant queries based on mutation type
        if (
          mutation.type === "itinerary-updated" ||
          mutation.type === "expenses-updated" ||
          mutation.type === "trip-updated" ||
          mutation.type === "trip-refreshed"
        ) {
          fetchTrip(id);
        } else if (mutation.type === "packing-updated" || mutation.type === "packing-deleted") {
          queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
        } else if (mutation.type === "journal-updated" || mutation.type === "journal-deleted") {
          queryClient.invalidateQueries({ queryKey: ["/api/v1/journal"] });
        } else if (mutation.type === "collaborators-updated") {
          fetchTrip(id);
          // CollaboratorManager keeps its own separate React Query cache
          // (["trips", id, "collaborators"]) rather than reading trip.collaborators
          // off this Zustand store — fetchTrip alone never touched it, so a
          // collaborator added from another tab/device/session left an
          // already-open "Manage Trip Team" dialog stuck showing stale data.
          queryClient.invalidateQueries({ queryKey: ["trips", id, "collaborators"] });
        }

        // Server-side background fills (coords, travel estimate): nobody to credit.
        if (mutation.type === "trip-refreshed") return;
        // Someone dropped out or left: who's in shows it, and the organiser is notified.
        if (mutation.silent) return;
        // Invited viewers see counts change in place; a toast per vote would cover the room.
        if ((useTripStore.getState().currentTrip as any)?.myRole === "viewer") return;

        // Atlas changes reach the actor's own tab too; don't call that "a collaborator".
        const me = useAuthStore.getState().user?.id;
        const mine = !!mutation.actorId && mutation.actorId === String(me ?? "");
        toast({
          live: true,
          title: `${mine ? "Atlas" : "A friend"} updated the ${mutation.type.split("-")[0]}`,
        });
      },
    );

    socket.on("atlas-thinking", ({ isThinking }: { isThinking: boolean }) => {
      setIsAtlasThinking(isThinking);
    });

    return () => {
      socket.off("trip-mutation");
      socket.off("atlas-thinking");
    };
  }, [id, queryClient, socketRef, toast, fetchTrip]);

  const [isEditing, setIsEditing] = useState(false);
  const [trimConfirm, setTrimConfirm] = useState<{
    updates: TripChanges;
    newDays: number;
    droppedDays: number;
  } | null>(null);
  // Drives the main Tabs below (was uncontrolled — defaultValue only sets
  // the initial tab, there was no way to jump to a tab programmatically)
  // and the "View on Map" flow: itinerary -> map tab + fly to that pin.
  const [activeMainTab, setActiveMainTab] = useState("itinerary");
  const [mapFocusTarget, setMapFocusTarget] = useState<{
    lat: number;
    lon: number;
    label?: string;
  } | null>(null);
  // Leaving the map is the end of it: coming back later must not jump there again,
  // least of all to a stop that has since been deleted.
  useEffect(() => {
    if (activeMainTab !== "map") setMapFocusTarget(null);
  }, [activeMainTab]);
  // label is required for a Places-tab search result: that place isn't in
  // the itinerary, so TripMap has no marker already built for it — without
  // a name to put on an ad-hoc marker, the "View on Map" click flew the
  // camera to empty coordinates with no pin and no popup at all
  // (live-reported). Itinerary activities already have a real marker built
  // from the itinerary array, so label is redundant (but harmless) there.
  const handleViewOnMap = (lat: number, lon: number, label?: string) => {
    setActiveMainTab("map");
    // A fresh object even for the same coordinates twice in a row, so
    // TripMap's focus effect (which keys off reference identity via the
    // dependency array) fires again on a second click of the same pin.
    setMapFocusTarget({ lat, lon, label });
  };

  // The reverse: map pin popup -> jump to Itinerary and scroll to/highlight
  // that activity's row.
  const [highlightActivityId, setHighlightActivityId] = useState<string | null>(null);
  const [highlightNonce, setHighlightNonce] = useState(0);
  const handleViewInItinerary = (activityId: string) => {
    setActiveMainTab("itinerary");
    setHighlightActivityId(activityId);
    setHighlightNonce((n) => n + 1); // same id twice in a row still re-triggers the scroll/highlight
  };
  const [isAtlasThinking, setIsAtlasThinking] = useState(false);
  const [tripForm, setTripForm] = useState({
    origin: "",
    destination: "",
    budget: "",
    days: "",
    groupSize: "",
    travelStyle: "",
    // travelStyle is the primary (first selected) for single-value consumers; travelStyles is the full multi-select set.
    travelStyles: [] as string[],
    status: "planning" as "planning" | "active" | "completed",
    notes: "",
    startDate: "",
    endDate: "",
  });

  const [aiBudget, setAiBudget] = useState("");
  const [aiGroupSize, setAiGroupSize] = useState("");
  const [aiNotes, setAiNotes] = useState("");
  const [planStage, setPlanStage] = useState<"idle" | "fetching" | "generating" | "done" | "error">(
    "idle",
  );
  /** The Places lists picked, the latest last. Without room for columns only that one shows. */
  const [picked, setPicked] = useState<PlaceKind[]>([]);
  const [placesRef, placesWidth] = useWidth();
  const placeColumns = placesWidth >= THREE_COLUMNS;
  // A list that isn't showing isn't searched for either: each search costs.
  const showsPlaces = (kind: PlaceKind) =>
    placeColumns ? picked.includes(kind) : picked[picked.length - 1] === kind;

  // Itinerary "View" button for a restaurant/cafe/hotel activity — jumps to
  // Places and turns on the matching category toggle so results are
  // immediately visible instead of landing on an empty tab the user then
  // has to know to click into themselves. placeName targets the search at
  // that exact place — live-reported: clicking View on "Sri Rudra Biryani
  // Palace" landed on a generic "restaurants near <destination>" list that
  // didn't contain it at all, since the category browse query never knew
  // which place was clicked. placesTarget overrides that generic query
  // with a name-specific one (see foodResults/hotelResults below) so the
  // clicked place actually shows up, and drives a highlight on its card.
  const [placesTarget, setPlacesTarget] = useState<{
    name: string;
    category: PlaceKind;
  } | null>(null);
  const targetOf = (kind: PlaceKind) => (placesTarget?.category === kind ? placesTarget.name : "");
  const showPlaces = (kind: PlaceKind) =>
    setPicked((all) => [...all.filter((k) => k !== kind), kind]);
  // Which city to look in, on a trip with several: today's until they pick another.
  const [pickedCity, setPickedCity] = useState("");
  const cities = trip && hasCities(trip) ? cityNames(trip) : [];
  // "Paris" and "Paris, France" are one button.
  const listed = (name: string) => cities.find((c) => sameCity(c, name));
  const near = !cities.length
    ? tripForm.destination
    : ((pickedCity && listed(pickedCity)) ?? listed(cityToday(trip!)) ?? cities[0]);
  /** The day a find joins: the first one there. */
  const nearDay = cities.length
    ? Array.from({ length: trip!.days }, (_, i) => placeOn(trip!, i).name).findIndex((c) =>
        sameCity(c, near),
      )
    : 0;
  const handleViewInPlaces = (category: PlaceKind, placeName?: string, dayIndex?: number) => {
    setActiveMainTab("places");
    if (cities.length && dayIndex !== undefined) setPickedCity(placeOn(trip!, dayIndex).name);
    setPlacesTarget(placeName ? { name: placeName, category } : null);
    showPlaces(category);
  };
  const togglePlaces = (kind: PlaceKind) => {
    if (!placeColumns || !picked.includes(kind)) return showPlaces(kind);
    setPicked((all) => all.filter((k) => k !== kind));
    if (targetOf(kind)) setPlacesTarget(null);
  };
  const [openApiLocations, setOpenApiLocations] = useState<
    Array<{
      id: string;
      name_en: string;
      name_local: string;
      transliteration: string;
      road?: string;
      city?: string;
      country: string;
      postcode?: string;
      lat: number;
      lon: number;
      display_name: string;
      source: string;
    }>
  >([]);
  const [openApiPlanning, setOpenApiPlanning] = useState<
    Array<{
      id: string;
      title: string;
      coords: { lat: number; lon: number };
      address: string;
      displayName: string;
    }>
  >([]);

  useEffect(() => {
    if (planStage === "fetching" || planStage === "generating" || planStage === "done") {
      try {
        dismiss();
        activeToastId.current = null;
      } catch {}
    }
  }, [planStage]);

  const {
    data: hotelResults,
    isLoading: hotelsLoading,
    isError: hotelsError,
    refetch: refetchHotels,
  } = useQuery<any>({
    queryKey: ["places_hotels", id, near, targetOf("hotels")],
    enabled: showsPlaces("hotels") && !!near,
    queryFn: async () => {
      const hotelQuery = targetOf("hotels")
        ? `${targetOf("hotels")} ${near || ""}`
        : "hotels near " + String(near || "");
      return fetchPlaces(hotelQuery);
    },
  });

  // Folds in this trip's own cuisine/dietary prefs (not the profile's defaults, which can diverge after creation).
  const cuisinePrefs = (trip as any)?.cuisinePreferences as string[] | undefined;
  const dietaryPrefs = (trip as any)?.dietaryPreferences as string[] | undefined;
  const restaurantQuery = [...(cuisinePrefs || []), ...(dietaryPrefs || [])].join(" ").trim()
    ? `${[...(cuisinePrefs || []), ...(dietaryPrefs || [])].join(" ")} restaurants near ${near || ""}`
    : `restaurants near ${near || ""}`;
  const {
    data: foodResults,
    isLoading: foodLoading,
    isError: foodError,
    refetch: refetchFood,
  } = useQuery<any>({
    queryKey: ["places_food", id, near, cuisinePrefs, dietaryPrefs, targetOf("food")],
    enabled: showsPlaces("food") && !!near,
    queryFn: async () => {
      const query = targetOf("food") ? `${targetOf("food")} ${near || ""}` : restaurantQuery;
      return fetchPlaces(query);
    },
  });

  const {
    data: sightsResults,
    isLoading: sightsLoading,
    isError: sightsError,
    refetch: refetchSights,
  } = useQuery<any>({
    queryKey: ["places_sights", id, near, targetOf("sights")],
    enabled: showsPlaces("sights") && !!near,
    queryFn: async () => {
      // Use the generic search endpoint which is more reliable (uses Google Places + fallbacks)
      // instead of the dedicated tourist-attractions endpoint which uses Overpass and can be flaky (502 errors)
      return fetchPlaces(
        targetOf("sights")
          ? `${targetOf("sights")} ${near || ""}`
          : "tourist attractions in " + String(near || ""),
      );
    },
  });

  const weatherCity = cities.length ? cityToday(trip!) : tripForm.destination;
  const {
    data: weather,
    isLoading: weatherLoading,
    isError: weatherError,
    refetch: loadWeather,
  } = useQuery<any>({
    queryKey: ["weather_forecast", weatherCity],
    enabled: !!weatherCity && !isRoomGuest,
    queryFn: () => fetchWeather(String(weatherCity)),
    refetchOnWindowFocus: false,
  });

  // Both throw on a failed request, so the cards can say so: a failure
  // used to leave "Fetching smart tips..." forever, or claim there were no
  // quiet spots. No retries: each attempt is a billed AI call, so they also
  // wait until someone opens the tab that shows them.
  const {
    data: hacks,
    isLoading: hacksLoading,
    isError: hacksFailed,
    refetch: loadHacks,
  } = useQuery<any>({
    queryKey: ["trip_hacks", id],
    enabled: activeMainTab === "overview" && !!trip && isAuthenticated && !isRoomGuest,
    retry: false,
    queryFn: () => apiRequestJson("GET", `/api/v1/trips/${id}/hacks`),
  });

  const {
    data: quietPlaces,
    isLoading: quietLoading,
    isError: quietFailed,
    refetch: loadQuiet,
  } = useQuery<any>({
    queryKey: ["trip_quiet_places", id],
    enabled: activeMainTab === "overview" && !!trip && isAuthenticated && !isRoomGuest,
    retry: false,
    queryFn: () => apiRequestJson("GET", `/api/v1/trips/${id}/quiet-places`),
  });

  // AI-backed cards can legitimately take 10-30s. Keep the user informed
  // instead of leaving a generic "Fetching..." on screen indefinitely.
  const [hacksTakingLong, setHacksTakingLong] = useState(false);
  const [quietTakingLong, setQuietTakingLong] = useState(false);
  useEffect(() => {
    if (!hacksLoading) {
      setHacksTakingLong(false);
      return;
    }
    const timer = setTimeout(() => setHacksTakingLong(true), 8000);
    return () => clearTimeout(timer);
  }, [hacksLoading]);
  useEffect(() => {
    if (!quietLoading) {
      setQuietTakingLong(false);
      return;
    }
    const timer = setTimeout(() => setQuietTakingLong(true), 8000);
    return () => clearTimeout(timer);
  }, [quietLoading]);

  useEffect(() => {
    try {
      const count = Array.isArray(sightsResults) ? sightsResults.length : 0;
      if (tripForm.destination) {
        logInfo("tourist_spots_shown", { destination: String(tripForm.destination), count });
      }
    } catch {}
  }, [sightsResults, tripForm.destination]);

  const segments = useMemo(() => {
    const arr = openApiPlanning.slice(0, 8);
    const distKm = (a: any, b: any) => haversineMeters(a.coords, b.coords) / 1000;
    const segs: Array<{ from: any; to: any; km: number; mins: number; mode: string }> = [];
    for (let i = 1; i < arr.length; i++) {
      const a = arr[i - 1],
        b = arr[i];
      const km = distKm(a, b);
      const mode = km < 2 ? "walk" : "transit";
      const speedKmh = mode === "walk" ? 4.5 : 20;
      const mins = Math.round((km / speedKmh) * 60);
      segs.push({ from: a, to: b, km: Math.round(km * 10) / 10, mins, mode });
    }
    return segs;
  }, [openApiPlanning]);

  useEffect(() => {
    try {
      logInfo("trip_detail_access_attempt", { tripId: id, isAuthenticated });
    } catch {}
  }, [id, isAuthenticated]);

  // Waits for auth to resolve (a hard-reload race otherwise landed on "Trip Not Found") and auto-retries once on failure.
  const retryCountRef = useRef(0);
  useEffect(() => {
    if (id && !authLoading && isAuthenticated) {
      retryCountRef.current = 0;
      fetchTrip(id);
    }
  }, [id, authLoading, isAuthenticated, fetchTrip]);

  useEffect(() => {
    if (error && !tripLoading && !trip && id && retryCountRef.current < 1) {
      retryCountRef.current += 1;
      const t = setTimeout(() => fetchTrip(id), 1200);
      return () => clearTimeout(t);
    }
  }, [error, tripLoading, trip, id, fetchTrip]);

  const retryTripFetch = () => {
    retryCountRef.current = 0;
    if (id) fetchTrip(id);
  };

  useEffect(() => {
    if (error && isUnauthorizedError(error)) {
      try {
        logError("trip_detail_unauthorized", { tripId: id });
      } catch {}
    }
  }, [error, id]);

  // Auto-fetch hero image if missing — once per trip. Keyed on the store's
  // trip (not the route id, which can be undefined while leaving the page:
  // live "POST /trips/undefined/image" 500s), and not re-run on every trip
  // update: the endpoint can fall back to billed Google Places.
  const image = useTripPhoto(trip?.destination, trip ?? undefined);
  const imageRequestedFor = useRef<string | null>(null);
  const tripKey = trip
    ? String((trip as { id?: string; _id?: string }).id ?? (trip as { _id?: string })._id ?? "")
    : "";
  useEffect(() => {
    if (!tripKey || !trip || !needsPhoto(trip) || !isAuthenticated) return;
    if (imageRequestedFor.current === tripKey) return;
    imageRequestedFor.current = tripKey;
    apiRequest("POST", `/api/v1/trips/${tripKey}/image`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const latest = useTripStore.getState().currentTrip;
        const latestKey = latest
          ? String(
              (latest as { id?: string; _id?: string }).id ??
                (latest as { _id?: string })._id ??
                "",
            )
          : "";
        if (data?.imageUrl && latest && latestKey === tripKey) {
          setCurrentTrip({
            ...latest,
            imageUrl: data.imageUrl,
            imageCaption: data.imageCaption,
            imageCredit: data.imageCredit,
          });
        }
      })
      .catch(() => {});
  }, [tripKey, trip, isAuthenticated, setCurrentTrip]);

  // Only this trip's entries: the whole journal (every trip, with photos)
  // used to be fetched and filtered here. Key stays under "/api/v1/journal"
  // so existing invalidations still refresh it.
  const {
    data: tripJournalEntries = [],
    isError: journalFailed,
    refetch: loadJournal,
  } = useQuery<JournalEntry[]>({
    queryKey: ["/api/v1/journal", "trip", id],
    queryFn: () => apiRequestJson("GET", `/api/v1/journal?tripId=${encodeURIComponent(id)}`),
    enabled: !!id && !isRoomGuest,
  });

  const trimItineraryMutation = useMutation({
    mutationFn: async (days: number) => {
      const response = await apiRequest("PUT", `/api/v1/trips/${id}/itinerary/trim`, { days });
      // apiRequest() doesn't throw on a non-2xx response (same footgun
      // documented in ItineraryManager.tsx's parseOrThrow) — without this
      // check, a failed trim (e.g. a stale editor-role collaborator now
      // demoted to viewer) would still resolve, and confirmTrimAndSave
      // would go on to save the lower day count as if the itinerary had
      // actually been trimmed, silently reintroducing the exact
      // days/itinerary mismatch this feature exists to prevent.
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || `Failed to trim itinerary (${response.status})`);
      }
      return data;
    },
  });

  const updateTripMutation = useMutation({
    mutationFn: async (updates: TripChanges) => {
      const response = await apiRequest("PUT", `/api/v1/trips/${id}`, updates);
      // apiRequest() doesn't throw on a non-2xx response (same footgun as
      // trimItineraryMutation above) -- without this, confirmTrimAndSave's
      // catch around this mutation could never actually fire for a real
      // server error, only for a network-level exception, silently
      // reintroducing the exact trim/day-count desync its own error
      // handling was written to catch.
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data?.error || `Failed to update trip (${response.status})`);
      }
      return data;
    },
    onSuccess: (saved: Trip) => {
      const fares = (t?: Trip | null) => t?.places?.filter((p) => p.fare !== undefined).length ?? 0;
      const cleared = fares(trip) > fares(saved);
      fetchTrip(id);
      invalidateTrips();
      toast({
        title: "Changes saved",
        description: cleared
          ? "The fares between cities were for the old group or currency, so they're cleared. Add them again under Budget."
          : undefined,
      });
      setIsEditing(false);
    },
    onError: (error) => {
      if (isUnauthorizedError(error)) {
        try {
          logError("trip_update_unauthorized", { tripId: id });
        } catch {}
      }
      toast({
        title: "Changes not saved",
        description: error.message || "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const deleteTripMutation = useMutation({
    mutationFn: () => apiRequestJson("DELETE", `/api/v1/trips/${id}`),
    onSuccess: () => {
      invalidateTrips();
      toast({ title: "Trip deleted" });
      setLocation("/app/home");
    },
    onError: () => {
      toast({
        title: "Trip not deleted",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const addActivityMutation = useMutation({
    mutationFn: async ({ dayIndex, activity }: { dayIndex: number; activity: any }) => {
      // apiRequestJson throws on a 4xx/5xx, so a rejected add reaches onError
      // instead of showing "Activity added".
      return apiRequestJson("POST", `/api/v1/trips/${id}/itinerary/activity`, {
        dayIndex,
        activity,
        cities: trip ? cityDays(trip) : undefined,
      });
    },
    onSuccess: () => {
      fetchTrip(id);
      toast({ title: "Stop added" });
    },
    onError: () => {
      toast({
        title: "Stop not added",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  // Places-tab results (hotels/restaurants/tourist spots) had zero path into
  // the trip — the only action was "Open Map", which bounced out to Google
  // Maps in a new tab even though the app already has the place's name,
  // address, and coordinates in hand. Adds it to Day 1 with a sensible type
  // per category; "View on Map" reuses the exact same focus mechanism the
  // Itinerary tab's own "View on map" button uses.
  const addPlaceToItinerary = (place: any, type: "accommodation" | "food" | "sightseeing") => {
    addActivityMutation.mutate({
      dayIndex: nearDay,
      activity: {
        title: place.name || place.title || "Untitled place",
        placeName: place.name || place.title,
        address: place.address,
        type,
        lat: place.location?.lat,
        lon: place.location?.lng,
        duration_minutes: 60,
      },
    });
  };

  const renderPlaceActions = (place: any, type: "accommodation" | "food" | "sightseeing") => {
    const hasCoords = place.location?.lat != null && place.location?.lng != null;
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        {/* Viewers can't change the itinerary; the server would reject it. */}
        {canEditTrip && (
          <button
            type="button"
            onClick={() => addPlaceToItinerary(place, type)}
            disabled={addActivityMutation.isPending}
            data-testid="button-add-place-to-itinerary"
            className="btn btn-sm"
          >
            Add to day {nearDay + 1}
          </button>
        )}
        {hasCoords && (
          <button
            type="button"
            onClick={() =>
              handleViewOnMap(place.location.lat, place.location.lng, place.name || place.title)
            }
            data-testid="button-view-place-on-map"
            className="btn btn-ghost btn-sm"
          >
            See on map
          </button>
        )}
      </div>
    );
  };

  const deleteActivityMutation = useMutation({
    mutationFn: async ({ dayIndex, activityId }: { dayIndex: number; activityId: string }) => {
      return apiRequestJson("DELETE", `/api/v1/trips/${id}/itinerary/activity/${activityId}`, {
        dayIndex,
      });
    },
    onSuccess: () => {
      fetchTrip(id);
      toast({ title: "Stop deleted" });
    },
    onError: () => {
      toast({
        title: "Stop not deleted",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    },
  });

  const handleMapAddActivity = async (activity: any, dayNumber: number) => {
    addActivityMutation.mutate({ dayIndex: dayNumber - 1, activity });
  };

  const handleMapDeleteActivity = async (dayIndex: number, activityIndex: number) => {
    if (!trip?.itinerary || !Array.isArray(trip.itinerary)) return;
    const day = trip.itinerary[dayIndex];
    if (!day) return;
    if (!day || !day.activities || !day.activities[activityIndex]) return;
    const activity = day.activities[activityIndex];
    deleteActivityMutation.mutate({ dayIndex, activityId: activity.id });
  };

  // Deep link from the dashboard's "Set dates" affordance: /app/trips/:id?edit=1
  // opens straight into the edit form — ONCE. Strip the param immediately so
  // it doesn't re-open the form every time `trip` refetches (e.g. right
  // after a successful save, which was reopening the editor).
  // Also when a notification for this trip is tapped with the trip already open.
  const search = useSearch();
  const [startInvite, setStartInvite] = useState(false);
  const [citiesOpen, setCitiesOpen] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("edit") === "1") {
      setIsEditing(true);
    }
    // ?tab=itinerary etc. — deep link straight to a tab (dashboard's
    // "Full itinerary →" link).
    const tab = params.get("tab");
    if (tab && ["overview", "itinerary", "map", "budget", "places"].includes(tab)) {
      setActiveMainTab(tab);
    }
    if (params.get("invite") === "1") setStartInvite(true);
    if (params.get("edit") === "1" || params.get("invite") === "1" || tab) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [search]);

  const seededFor = useRef("");
  const seeded = useRef(tripForm);
  useEffect(() => {
    // Only reseed from the store when the edit form is closed — a background refresh mid-edit (socket broadcast, query invalidation) would otherwise revert typed values.
    // The first load always seeds: ?edit=1 opens the form before the trip arrives.
    if (trip && (!isEditing || seededFor.current !== String(trip.id))) {
      seededFor.current = String(trip.id);
      const seed = {
        origin: trip.origin || "",
        destination: trip.destination,
        budget: trip.budget?.toString() || "",
        days: trip.days.toString(),
        groupSize: trip.groupSize?.toString() || "",
        travelStyle: trip.travelStyle,
        travelStyles:
          Array.isArray((trip as any).travelStyles) && (trip as any).travelStyles.length > 0
            ? (trip as any).travelStyles
            : trip.travelStyle
              ? [trip.travelStyle]
              : [],
        status: trip.status as "planning" | "active" | "completed",
        notes: trip.notes || "",
        startDate: trip.startDate ? new Date(trip.startDate).toISOString().split("T")[0] : "",
        endDate: trip.endDate ? new Date(trip.endDate).toISOString().split("T")[0] : "",
      };
      seeded.current = seed;
      setTripForm(seed);
      setAiBudget(trip.budget?.toString() || "");
      setAiGroupSize(trip.groupSize?.toString() || "");
      setAiNotes(trip.notes || "");
    }
  }, [trip, isEditing]);

  // The two dates and the number of days say the same thing, so changing one moves the other.
  const setDates = (change: { startDate?: string; endDate?: string; days?: string }) =>
    setTripForm((prev) => {
      const next = { ...prev, ...change };
      const start = Date.parse(next.startDate);
      const days = parseInt(next.days);
      if (change.endDate) {
        const span = Math.round((Date.parse(next.endDate) - start) / 86_400_000) + 1;
        if (span > 0) next.days = String(span);
      } else if (!next.startDate) {
        next.endDate = "";
      } else if (days > 0 && days <= 365) {
        next.endDate = new Date(start + (days - 1) * 86_400_000).toISOString().slice(0, 10);
      }
      return next;
    });

  const handleSave = () => {
    if (
      !tripForm.destination ||
      !tripForm.days ||
      !tripForm.groupSize ||
      tripForm.travelStyles.length === 0
    ) {
      toast({
        title: "Almost there",
        description: "Add where you're going, how long for, how many of you and a trip style.",
        variant: "destructive",
      });
      return;
    }

    const all: TripChanges = {
      origin: tripForm.origin,
      destination: tripForm.destination,
      budget: parseFloat(tripForm.budget) || 0,
      days: parseInt(tripForm.days),
      groupSize: parseInt(tripForm.groupSize),
      travelStyle: tripForm.travelStyles[0] as
        | "budget"
        | "standard"
        | "luxury"
        | "adventure"
        | "relaxed"
        | "family"
        | "cultural"
        | "culinary",
      travelStyles: tripForm.travelStyles as (
        | "budget"
        | "standard"
        | "luxury"
        | "adventure"
        | "relaxed"
        | "family"
        | "cultural"
        | "culinary"
      )[],
      status: tripForm.status,
      notes: tripForm.notes,
      ...(tripForm.startDate
        ? {
            startDate: new Date(tripForm.startDate).toISOString(),
            endDate: (() => {
              const s = new Date(tripForm.startDate);
              const e = tripForm.endDate
                ? new Date(tripForm.endDate)
                : new Date(s.getTime() + (parseInt(tripForm.days) - 1) * 86_400_000);
              return e.toISOString();
            })(),
          }
        : { startDate: null, endDate: null }),
    };

    // Only what was changed: a friend may have changed the rest since this opened.
    const changed = (...fields: Array<keyof typeof tripForm>) =>
      fields.some((f) => String(tripForm[f] ?? "") !== String(seeded.current[f] ?? ""));
    const together: Partial<Record<string, Parameters<typeof changed>>> = {
      travelStyle: ["travelStyles"],
      days: ["days", "startDate", "endDate"],
      startDate: ["days", "startDate", "endDate"],
      endDate: ["days", "startDate", "endDate"],
    };
    // Several cities: these follow from the cities, and the server works them out.
    const fromCities = trip && hasCities(trip) ? ["destination", "days", "endDate"] : [];
    const updates: TripChanges = Object.fromEntries(
      Object.entries(all).filter(
        ([key]) =>
          !fromCities.includes(key) &&
          changed(...(together[key] ?? [key as keyof typeof tripForm])),
      ),
    );
    if (!Object.keys(updates).length) {
      setIsEditing(false);
      return;
    }

    const newDays = parseInt(tripForm.days);
    if (updates.days && trip && trip.itinerary && newDays < trip.itinerary.length) {
      setTrimConfirm({ updates, newDays, droppedDays: trip.itinerary.length - newDays });
      return;
    }
    updateTripMutation.mutate(updates);
  };

  const confirmTrimAndSave = async () => {
    if (!trimConfirm) return;
    try {
      await trimItineraryMutation.mutateAsync(trimConfirm.newDays);
    } catch (error: any) {
      toast({
        title: "Days not removed",
        description: error?.message || "The itinerary was not changed. Please try again.",
        variant: "destructive",
      });
      return;
    }
    // The itinerary is already trimmed server-side; a failed day-count update can't reopen the dialog, so surface a distinct error toast instead.
    try {
      await updateTripMutation.mutateAsync(trimConfirm.updates);
    } catch (error: any) {
      toast({
        title: "Days removed, but the rest didn't save",
        description:
          "The extra days were removed, but saving the new day count failed. Please reopen Edit Trip and save again.",
        variant: "destructive",
      });
    }
    setTrimConfirm(null);
  };

  const handleDelete = () => {
    deleteTripMutation.mutate();
  };

  const toggleShare = async (isPublic: boolean) => {
    if (!id) return;
    setShareLoading(true);
    try {
      setCurrentTrip(await apiRequestJson("POST", `/api/v1/trips/${id}/share`, { isPublic }));
      toast({
        title: isPublic ? "Link created" : "Link disabled",
        description: isPublic
          ? "Anyone with the link can now view this trip (read-only)."
          : "The share link no longer works.",
      });
    } catch (e: any) {
      toast({
        title: "Sharing didn't change",
        description: e?.message || "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setShareLoading(false);
    }
  };

  // Closing the form puts the saved values back.
  const handleCancel = () => setIsEditing(false);

  // TravelStyle's type allows both "Adventure" and "adventure" (the import-
  // schedule flow can produce either), but travelStyles' own ids are always
  // lowercase — a trip created via that path never matched a style tile
  // here without normalizing case first.

  const generatePlanMutation = useMutation({
    mutationFn: async () => {
      const destination = String(tripForm.destination || "").trim();
      if (!destination) throw new Error("400:destination_required");
      // clear any stale toasts before starting a new run
      try {
        dismiss();
      } catch {}
      setPlanStage("fetching");
      logInfo("plan_generate_start", { tripId: id, destination });
      const schema = z.object({
        query: z.string(),
        page: z.number(),
        pageSize: z.number(),
        total: z.number(),
        items: z.array(
          z.object({
            id: z.string(),
            name_en: z.string(),
            name_local: z.string(),
            transliteration: z.string(),
            road: z.string().optional(),
            city: z.string().optional(),
            country: z.string(),
            postcode: z.string().optional(),
            lat: z.number(),
            lon: z.number(),
            display_name: z.string(),
            source: z.string(),
          }),
        ),
      });
      const placesRes = await apiRequest(
        "GET",
        `/api/v1/places/tourist-attractions?location=${encodeURIComponent(destination)}&pageSize=50`,
      );
      const placesJson = await placesRes.json();
      const parsed = schema.safeParse(placesJson);
      if (!parsed.success) {
        logError("open_api_invalid_format", {
          destination,
          error: String(parsed.error?.message || parsed.error),
        });
        throw new Error("invalid_response_format");
      }
      const items = parsed.data.items;
      logInfo("open_api_success", { destination, count: items.length });
      const planning = items.map((i) => ({
        id: i.id,
        title: i.name_en,
        coords: { lat: i.lat, lon: i.lon },
        address: [i.road, i.city, i.country, i.postcode].filter(Boolean).join(", "),
        displayName: i.display_name,
      }));
      setOpenApiLocations(items);
      setOpenApiPlanning(planning);
      setPlanStage("generating");
      const payload = {
        location: tripForm.destination,
        budget: aiBudget ? parseFloat(aiBudget) : (trip?.budget ?? undefined),
        people: aiGroupSize
          ? parseInt(aiGroupSize)
          : trip?.groupSize
            ? parseInt(trip.groupSize.toString())
            : undefined,
        notes: aiNotes || tripForm.notes || undefined,
        days: parseInt(tripForm.days),
        travelStyle: tripForm.travelStyle,
        transportMode: trip?.transportMode || undefined,
      };
      const makeRequest = async () => {
        const response = await apiRequest("POST", `/api/v1/trips/${id}/ai-plan`, payload);
        const json = await response.json();
        if (!response.ok) throw new Error(`${response.status}: ${json?.error || ""}`);
        logInfo("ai_plan_success", { tripId: id, destination });
        return json;
      };

      return makeRequest();
    },
    onSuccess: (data: any) => {
      setPlanStage("done");
      const already = !!(data && (data as any).__alreadyGenerated);
      if (!already) {
        fetchTrip(id);
      }
      try {
        dismiss();
        activeToastId.current = null;
      } catch {}
      toast({
        title: already ? "You already have a plan" : "Your plan is ready",
        description: already
          ? "Your existing plan is shown below."
          : "Your plan has been added below.",
      });
      try {
        const el = document.querySelector(".prose.prose-invert");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch {}
    },
    onError: (error) => {
      setPlanStage("error");
      if (isUnauthorizedError(error)) {
        try {
          logError("plan_generate_unauthorized", { tripId: id });
        } catch {}
      }
      const msg = String((error as any)?.message || "");
      if (msg === "invalid_response_format") {
        const t = toast({
          title: "That plan didn't make sense",
          description: "The location data received was not in the expected format.",
          variant: "destructive",
        });
        activeToastId.current = t.id;
        return;
      }
      if (/^400:/.test(msg)) {
        const desc =
          msg.split(":").slice(1).join(":").trim() ||
          "Invalid input. Please review the fields and try again.";
        const t = toast({ title: "Check the details", description: desc, variant: "destructive" });
        activeToastId.current = t.id;
        return;
      }
      if (/^429:/.test(msg)) {
        const desc =
          msg.split(":").slice(1).join(":").trim() ||
          "Too many requests. Please wait a moment and try again.";
        const t = toast({ title: "One moment", description: desc, variant: "destructive" });
        activeToastId.current = t.id;
        return;
      }
      const t = toast({
        title: "No new plan this time",
        description: msg || "Try again in a moment.",
        variant: "destructive",
      });
      activeToastId.current = t.id;
      logError("plan_generate_error", { tripId: id, message: msg });
    },
  });

  // Only shown once the auto-retry above has already fired (retryCountRef
  // reaches 1) — a fresh failure gets one silent retry first, so this only
  // renders for something that's actually still broken a second later.
  const hasTripError = !!error && !tripLoading && !trip && retryCountRef.current >= 1;
  if (hasTripError) {
    const isAuthIssue = errorStatus === 401;
    const isNotFound = errorStatus === 404 || errorStatus === 403;
    return (
      <div className="page">
        <Empty
          page
          title={
            isAuthIssue
              ? "Sign in to see this"
              : isNotFound
                ? "No trip here"
                : "The trip didn't load"
          }
          action={
            <div className="flex flex-wrap gap-3">
              {!isNotFound && <Button onClick={retryTripFetch}>Try again</Button>}
              <Link href="/app/trips" className="btn">
                Your trips
              </Link>
            </div>
          }
        >
          {isAuthIssue
            ? "Your session needs to be confirmed before this trip can open."
            : isNotFound
              ? "It was deleted, or you're not on it any more."
              : "Your connection may be slow. The trip itself is safe."}
        </Empty>
      </div>
    );
  }

  // Only show the full-page spinner on the true initial load (no trip data
  // yet). Every itinerary/expense/collaborator edit re-fetches the trip in
  // the background via fetchTrip(), which flips this same tripLoading flag —
  // if we unmount the whole page on every one of those, the Tabs component
  // below remounts and resets to its defaultValue, silently kicking the user
  // back to the Overview tab after every save.
  // Also covers the brief window between a first failed fetch and the
  // scheduled auto-retry above — without this, that gap rendered nothing
  // (a blank flash) for ~1.2s before either the retry's spinner or the
  // error screen took over.
  const awaitingRetry = !!error && !tripLoading && !trip && retryCountRef.current < 1;
  if ((tripLoading || awaitingRetry) && !trip) {
    return (
      <div className="page">
        <Still label="Opening your trip" />
      </div>
    );
  }

  if (!trip) {
    return null;
  }

  if (isInviteViewer && !canEditTrip) {
    return <GuestRoomView trip={trip} presenceMembers={presenceMembers} />;
  }

  // The Budget tab's own sums, so the two can't disagree.
  const money = tripMoney(trip, fx.rates);
  const facts: Array<[string, string]> = [
    ["Length", `${trip.days} ${Number(trip.days) === 1 ? "day" : "days"}`],
    [
      "Group",
      /^\d+$/.test(String(trip.groupSize))
        ? `${trip.groupSize} ${Number(trip.groupSize) === 1 ? "person" : "people"}`
        : String(trip.groupSize || "Just you").replace("-", " "),
    ],
    ["Budget", money.budget > 0 ? fx.both(money.budget) : "Not set"],
    [
      "Estimated cost",
      money.estimated > 0
        ? [fx.both(money.estimated), notIncluded(money)].filter(Boolean).join(". ")
        : "Nothing priced yet",
    ],
    ["Spent", fx.both(money.paid)],
    ["Trip style", tripStyleName(trip as any)],
    ["Getting there", trip.transportMode || ""],
    ["From", trip.origin || ""],
    [
      (keptSince(weather) ? "Weather" : "Weather now") +
        (cities.length ? ` in ${short(weatherCity)}` : ""),
      weatherSource(weather)
        ? `${Math.round(weather.current.temperature)}°C, ${weather.current.condition}` +
          (keptSince(weather) && ` at ${keptSince(weather)}`)
        : weatherLoading
          ? "Checking"
          : "Not available",
    ],
  ];

  const placeName = (p: any) =>
    String(
      p.name ||
        p.title ||
        p.name_en ||
        p.name_local ||
        p.display_name?.split(",")[0] ||
        "Unnamed place",
    );
  const placeAddress = (p: any) =>
    String(
      p.address ||
        (p.display_name?.includes(",")
          ? p.display_name.split(",").slice(1).join(",").trim()
          : p.display_name) ||
        "",
    );
  const placeLists = [
    {
      key: "hotels",
      label: "Hotels",
      kind: "hotels",
      type: "accommodation",
      items: hotelResults,
      loading: hotelsLoading,
      failed: hotelsError,
      retry: refetchHotels,
    },
    {
      key: "restaurants",
      label: "Restaurants",
      kind: "food",
      type: "food",
      items: foodResults,
      loading: foodLoading,
      failed: foodError,
      retry: refetchFood,
    },
    {
      key: "spots",
      label: "Sights",
      kind: "sights",
      type: "sightseeing",
      items: sightsResults,
      loading: sightsLoading,
      failed: sightsError,
      retry: refetchSights,
    },
  ] as const;

  // On the trip: which stop is next, by the clock.
  const today =
    trip.status === "active" && Array.isArray(trip.itinerary)
      ? trip.itinerary.find(
          (d) => d.date && new Date(d.date).toDateString() === new Date().toDateString(),
        )
      : undefined;
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  const nextStop =
    today &&
    sortByTime(today.activities).find((a) => a.time && parseTimeToMinutes(a.time) >= nowMinutes);

  const plan = (Array.isArray(trip.itinerary) ? trip.itinerary : []).map((d, i) => ({
    index: i,
    label: d.day || i + 1,
    spots: sortByTime((d.activities || []) as any[]),
  }));
  const spots = plan.flatMap((d) => d.spots);
  const unvoted = spots.filter((a) => a.id && asVote(a.myVote) === 0);
  const solo = isOwner && !trip.collaborators?.length;
  const out = isOut(trip, currentUserId);
  const closed = isClosed(trip);
  const left =
    !closed && activeMainTab === "itinerary" && !isEditing && !solo && !out ? unvoted.length : 0;
  const top = topThree(
    plan.flatMap((d) =>
      d.spots.map((a) => ({
        id: String(a.id),
        title: a.title || a.placeName,
        day: d.label,
        score: a.votes ?? 0,
        going: `${tally(a, asVote(a.myVote)).going}`,
      })),
    ),
  );

  return (
    <div className="room trip-page">
      <style>{`
        @media print {
          @page { margin: 1cm; size: auto; }
          :root { --ground: #fff; --text: #000; --soft: #333; --hair: #ccc; }
          .hero, .no-print, button, [role="tablist"], .day-strip, .brief-vote, .brief { display: none !important; }
          .room-split { display: block !important; }
          .room-sheet { background: none !important; }
        }
      `}</style>
      <ScrollHero
        compact
        reveal
        inApp
        image={image}
        destination={trip.destination}
        titleTestId="trip-title"
        lead={
          <Link href="/app/trips" className="hero-lead" aria-label="Your trips">
            <ArrowLeft aria-hidden size={22} />
          </Link>
        }
        action={
          !isEditing && (
            <>
              {statusGone && left > 0 && (
                <button
                  type="button"
                  className="btn btn-main btn-sm"
                  onClick={spotFocus.next}
                  data-testid="vote-jump-bar"
                >
                  {left} to vote
                </button>
              )}
              {id && (
                <CollaboratorManager
                  tripId={id}
                  ownerId={trip.userId}
                  hasInviteLink={(trip as any).inviteEnabled !== false}
                  quiet={left > 0}
                  startOpen={startInvite}
                />
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="btn btn-sm btn-icon"
                    aria-label="More for this trip"
                    data-testid="button-trip-more"
                  >
                    <MoreHorizontal aria-hidden />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuItem onSelect={toggleChat} data-testid="button-trip-atlas">
                    Ask Atlas
                  </DropdownMenuItem>
                  {/* Edit is for the owner and editors; the server only lets the
                    owner share or delete. */}
                  {canEditTrip && (
                    <DropdownMenuItem
                      onSelect={() => setIsEditing(true)}
                      data-testid="button-edit-trip"
                    >
                      Edit trip details
                    </DropdownMenuItem>
                  )}
                  {canEditTrip && (
                    <DropdownMenuItem
                      onSelect={() => setCitiesOpen(true)}
                      data-testid="button-trip-cities"
                    >
                      {hasCities(trip) ? "Change the cities" : "Add another city"}
                    </DropdownMenuItem>
                  )}
                  {isOwner && (
                    <DropdownMenuItem
                      onSelect={() => setShareDialogOpen(true)}
                      data-testid="button-share-trip"
                    >
                      Share a read-only copy
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onSelect={() => {
                      setActiveMainTab("itinerary");
                      // Let the menu close and the plan mount before printing.
                      setTimeout(() => window.print(), 300);
                    }}
                    data-testid="button-print-itinerary"
                  >
                    Print the plan
                  </DropdownMenuItem>
                  {isOwner && (
                    <DropdownMenuItem
                      onSelect={() => setDeleteConfirmOpen(true)}
                      data-testid="button-delete-trip"
                    >
                      Delete trip
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )
        }
      >
        <p className="stage-line">
          {tripDates(trip.days, trip.startDate, trip.endDate)}
          {hasCities(trip) && <span data-testid="trip-route">{routeLine(trip)}</span>}
        </p>
      </ScrollHero>

      <div className="room-sheet">
        {!isEditing && <NotifyPrompt />}
        {isEditing ? (
          <form
            className="trip-form"
            data-testid="trip-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
          >
            <h2 className="side-title">Edit trip</h2>
            {hasCities(trip) && (
              <div data-testid="edit-cities">
                <h3>{routeLine(trip)}</h3>
                <p className="mt-1 text-muted-foreground">
                  {trip.days} days in all. The number of days comes from the cities.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-3"
                  onClick={() => setCitiesOpen(true)}
                >
                  Change the cities
                </Button>
              </div>
            )}
            <div hidden={hasCities(trip)}>
              <Label htmlFor="trip-destination">Destination</Label>
              <Input
                id="trip-destination"
                value={tripForm.destination}
                onChange={(e) => setTripForm((prev) => ({ ...prev, destination: e.target.value }))}
                data-testid="input-edit-destination"
                required
              />
            </div>
            <div>
              <Label htmlFor="trip-starting-location">Starting from</Label>
              <Input
                id="trip-starting-location"
                value={tripForm.origin}
                onChange={(e) => setTripForm((prev) => ({ ...prev, origin: e.target.value }))}
                placeholder="Your city"
              />
            </div>
            <div className="trip-form-pair">
              <div>
                <Label htmlFor="edit-start-date">First day</Label>
                <Input
                  id="edit-start-date"
                  type="date"
                  value={tripForm.startDate}
                  onChange={(e) => setDates({ startDate: e.target.value })}
                  data-testid="input-edit-start-date"
                />
              </div>
              <div hidden={hasCities(trip)}>
                <Label htmlFor="edit-end-date">Last day</Label>
                <Input
                  id="edit-end-date"
                  type="date"
                  min={tripForm.startDate || undefined}
                  value={tripForm.endDate}
                  onChange={(e) => setDates({ endDate: e.target.value })}
                  data-testid="input-edit-end-date"
                />
              </div>
            </div>
            <div className="trip-form-pair">
              <div hidden={hasCities(trip)}>
                <Label htmlFor="trip-days">Number of days</Label>
                <Input
                  id="trip-days"
                  type="number"
                  min="1"
                  max="365"
                  value={tripForm.days}
                  onChange={(e) => setDates({ days: e.target.value })}
                  data-testid="input-edit-duration"
                  required
                />
              </div>
              <div>
                <Label htmlFor="trip-budget-inr">Budget ({normalizeCurrency(trip.currency)})</Label>
                <Input
                  id="trip-budget-inr"
                  type="number"
                  min="0"
                  step="any"
                  value={tripForm.budget}
                  onChange={(e) => setTripForm((prev) => ({ ...prev, budget: e.target.value }))}
                  data-testid="input-edit-budget"
                />
              </div>
            </div>
            {Array.isArray(trip.itinerary) &&
              trip.itinerary.length > 0 &&
              Number(tripForm.days) < trip.itinerary.length && (
                <p className="font-semibold">
                  Your plan covers {trip.itinerary.length}{" "}
                  {trip.itinerary.length === 1 ? "day" : "days"}. Before saving, we'll ask you to
                  confirm removing the extra{" "}
                  {trip.itinerary.length - Number(tripForm.days) === 1 ? "day" : "days"}.
                </p>
              )}
            <div className="trip-form-pair">
              <div>
                <Label htmlFor="trip-status">Status</Label>
                <Select
                  value={tripForm.status}
                  onValueChange={(value: "planning" | "active" | "completed") =>
                    setTripForm((prev) => ({ ...prev, status: value }))
                  }
                >
                  <SelectTrigger id="trip-status" data-testid="select-edit-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="planning">Planning</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="trip-group-size">Group size</Label>
                <Select
                  value={tripForm.groupSize}
                  onValueChange={(value) => setTripForm((prev) => ({ ...prev, groupSize: value }))}
                >
                  <SelectTrigger id="trip-group-size" data-testid="select-edit-group-size">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {/* Imported and older trips can hold an exact head count. */}
                    {!["", "1", "2", "4", "8", "15", "30"].includes(tripForm.groupSize) && (
                      <SelectItem value={tripForm.groupSize}>
                        {tripForm.groupSize} people
                      </SelectItem>
                    )}
                    <SelectItem value="1">Just me</SelectItem>
                    <SelectItem value="2">2 people</SelectItem>
                    <SelectItem value="4">3 to 5 people</SelectItem>
                    <SelectItem value="8">6 or more</SelectItem>
                    <SelectItem value="15">10 to 20</SelectItem>
                    <SelectItem value="30">Over 20</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <fieldset>
              <legend className="mb-2 font-semibold">Trip style. Pick any that fit.</legend>
              <div className="flex flex-wrap gap-2">
                {TRIP_STYLES.map((style) => {
                  const selected = tripForm.travelStyles.includes(style.id);
                  return (
                    <button
                      key={style.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        setTripForm((prev) => {
                          const next = selected
                            ? prev.travelStyles.filter((s) => s !== style.id)
                            : [...prev.travelStyles, style.id];
                          // travelStyle stays the first pick for code that reads one.
                          return { ...prev, travelStyles: next, travelStyle: next[0] || "" };
                        })
                      }
                      className="btn"
                      data-testid={`edit-travel-style-${style.id}`}
                    >
                      {style.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <div>
              <Label htmlFor="trip-notes">Notes</Label>
              <Textarea
                id="trip-notes"
                value={tripForm.notes}
                onChange={(e) => setTripForm((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="Anything the group should know"
                data-testid="textarea-edit-notes"
              />
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                type="submit"
                disabled={updateTripMutation.isPending}
                className="flex-1"
                data-testid="button-save-trip"
              >
                {updateTripMutation.isPending ? "Saving" : "Save changes"}
              </Button>
              <Button
                type="button"
                onClick={handleCancel}
                variant="outline"
                data-testid="button-cancel-edit"
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <>
            <BeforeYouGo
              trip={trip}
              weather={weather}
              weatherFailed={weatherError && !weather}
              onRetryWeather={loadWeather}
              onShowHotels={() => handleViewInPlaces("hotels")}
            />
            <Tabs
              value={activeMainTab}
              onValueChange={(tab) => {
                setActiveMainTab(tab);
                // Further down, the new tab would open with its top under the bar.
                if (tabsStuck)
                  requestAnimationFrame(() =>
                    document.querySelector(".tabs-top")?.scrollIntoView({ block: "start" }),
                  );
              }}
            >
              <div className="tabs-top" ref={tabsTop} />
              <TabsList className="trip-tabs" data-stuck={tabsStuck || undefined}>
                <TabsTrigger value="itinerary" data-testid="tab-itinerary">
                  Plan
                </TabsTrigger>
                <TabsTrigger value="map" data-testid="tab-map">
                  Map
                </TabsTrigger>
                <TabsTrigger value="budget" data-testid="tab-budget">
                  Budget
                </TabsTrigger>
                <TabsTrigger value="places" data-testid="tab-places">
                  Places
                </TabsTrigger>
                <TabsTrigger value="overview" data-testid="tab-overview">
                  Details
                </TabsTrigger>
              </TabsList>

              {isAtlasThinking && (
                <p className="atlas-busy" role="status">
                  Atlas is working on this trip
                </p>
              )}

              <TabsContent value="itinerary" className={solo ? "trip-solo" : "room-split"}>
                <p className="tab-note">
                  {solo
                    ? "Your day-by-day plan. Add, move or change any stop."
                    : closed
                      ? "Your day-by-day plan."
                      : 'Your day-by-day plan. Tap "I\'m in" or "Skip" so the group knows.'}
                </p>
                {out && <OutNote tripId={String(trip.id)} />}
                {!solo && !out && !closed && spots.length > 0 && (
                  <VotePrompt
                    total={spots.length}
                    left={unvoted.length}
                    onJump={spotFocus.next}
                    statusRef={status}
                  />
                )}
                <div className="room-plan">
                  {(trip.voting || (!solo && spots.length > 0)) && (
                    <Voting trip={trip} isOwner={isOwner} people={people} />
                  )}
                  {today && (
                    <div className="next-stop">
                      <p>{nextStop ? "Next stop today" : "Nothing else planned today"}</p>
                      {nextStop && (
                        <p className="h-tall mt-1">
                          {nextStop.time} {nextStop.title || nextStop.placeName}
                        </p>
                      )}
                    </div>
                  )}
                  {spots.length > 0 && (
                    <DayStrip
                      days={plan.map((d) => ({ ...d, count: d.spots.length }))}
                      litDay={spotFocus.litDay}
                    />
                  )}
                  <section className="plan" aria-label="The plan">
                    <ItineraryManager
                      trip={trip}
                      onViewOnMap={handleViewOnMap}
                      highlightActivityId={highlightActivityId}
                      highlightNonce={highlightNonce}
                      litId={spotFocus.lit}
                      onVoted={spotFocus.settle}
                      onViewInPlaces={handleViewInPlaces}
                      solo={solo}
                    />
                  </section>
                  <Skipped trip={trip} isOwner={isOwner} />
                </div>
                {!solo && (
                  <TripBrief top={top} onPick={spotFocus.show}>
                    <Crew people={people} />
                    {!isOwner && <MyStatus tripId={String(trip.id)} out={out} />}
                  </TripBrief>
                )}
                <p className="sr-only" aria-live="polite" data-testid="spot-announce">
                  {spotFocus.announce}
                </p>
              </TabsContent>

              <TabsContent value="map" className="trip-tab">
                <p className="tab-note">Your planned stops, in visiting order.</p>
                {spots.length === 0 && (
                  <Empty
                    trail
                    title="No stops on the map yet"
                    testId="map-empty"
                    action={
                      <Button onClick={() => setActiveMainTab("itinerary")}>Go to the plan</Button>
                    }
                  >
                    Stops you add to the plan get a pin here.
                  </Empty>
                )}
                <Suspense fallback={<Still label="Opening the map" />}>
                  <TripMap
                    destination={trip.destination}
                    cityOf={cities.length ? (i) => placeOn(trip, i).name : undefined}
                    itinerary={Array.isArray(trip.itinerary) ? trip.itinerary : []}
                    startDate={trip.startDate}
                    onAddActivity={canEditTrip ? handleMapAddActivity : undefined}
                    onDeleteActivity={canEditTrip ? handleMapDeleteActivity : undefined}
                    onViewInItinerary={handleViewInItinerary}
                    focusTarget={mapFocusTarget}
                    tripStatus={trip.status}
                  />
                  <DownloadMap
                    tripId={String(trip.id)}
                    name={trip.destination}
                    itinerary={trip.itinerary}
                    startDate={trip.startDate}
                  />
                </Suspense>
              </TabsContent>

              <TabsContent value="budget" className="trip-tab">
                <p className="tab-note">
                  Estimates and what you've spent. These aren't booked prices.
                </p>
                <Suspense fallback={<Still label="Opening the budget" />}>
                  <BudgetTracker
                    trip={trip}
                    canEdit={canEditTrip}
                    onFares={() => setCitiesOpen(true)}
                  />
                </Suspense>
              </TabsContent>

              <TabsContent value="places" className="trip-tab">
                <p className="tab-note">Ideas nearby. Nothing joins your plan until you add it.</p>
                <div id="suggested-places-section" ref={placesRef}>
                  {cities.length > 0 && (
                    <div
                      className="mb-6 flex flex-wrap gap-2"
                      role="group"
                      aria-label="City to look in"
                    >
                      {cities.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className="btn btn-sm"
                          aria-pressed={c === near}
                          onClick={() => {
                            setPickedCity(c);
                            setPlacesTarget(null);
                          }}
                          data-testid={`button-places-city-${short(c)}`}
                        >
                          {short(c)}
                        </button>
                      ))}
                    </div>
                  )}
                  <h2>What are you looking for?</h2>
                  <div
                    className={placeColumns ? "mt-4 flex flex-wrap gap-2" : "tabline mt-2"}
                    role="group"
                    aria-label="Places to show"
                  >
                    {placeLists.map((l) => (
                      <button
                        key={l.key}
                        type="button"
                        className={placeColumns ? "btn" : undefined}
                        aria-pressed={showsPlaces(l.kind)}
                        onClick={() => togglePlaces(l.kind)}
                        data-testid={`button-toggle-${l.key}`}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                  {!picked.length && (
                    <Empty trail title="Nothing showing yet" testId="places-empty">
                      Pick hotels, restaurants or sights above to see what's around{" "}
                      {cities.length ? short(near) : trip.destination}.
                    </Empty>
                  )}
                  <div
                    className={placeColumns ? "place-lists" : undefined}
                    data-testid="place-lists"
                  >
                    {placeLists
                      .filter((l) => showsPlaces(l.kind))
                      .map((l) => {
                        const wanted = targetOf(l.kind);
                        const isWanted = (p: any) =>
                          !!wanted && wanted.toLowerCase().includes(placeName(p).toLowerCase());
                        // The one they came for goes first, so the cut never drops it.
                        const items = [...(l.items || [])]
                          .sort((a, b) => Number(isWanted(b)) - Number(isWanted(a)))
                          .slice(0, 5);
                        return (
                          <section key={l.key} data-testid={`places-${l.key}`}>
                            <h3 className={placeColumns ? "h-tall" : "sr-only"}>{l.label}</h3>
                            {wanted && (
                              <p className="mt-1" data-testid="places-target-banner">
                                Results for "{wanted}".{" "}
                                <button
                                  type="button"
                                  className="link"
                                  onClick={() => setPlacesTarget(null)}
                                  data-testid={`button-show-all-${l.key}`}
                                >
                                  Show all {l.label.toLowerCase()}
                                </button>
                              </p>
                            )}
                            {l.loading ? (
                              <Empty trail busy title={`Looking for ${l.label.toLowerCase()}`} />
                            ) : l.failed ? (
                              <div className="py-4" data-testid={`error-${l.key}`}>
                                <p className="mb-3">
                                  The search failed, so we can't tell what's there.
                                </p>
                                <Button
                                  variant="outline"
                                  onClick={() => l.retry()}
                                  data-testid={`button-retry-${l.key}`}
                                >
                                  Try again
                                </Button>
                              </div>
                            ) : items.length === 0 ? (
                              <Empty trail title={`No ${l.label.toLowerCase()} found`}>
                                The search worked, but nothing came back for{" "}
                                {cities.length ? short(near) : trip.destination}.
                              </Empty>
                            ) : (
                              <ul className="rows mt-2">
                                {items.map((p: any) => (
                                  <li
                                    key={p.id}
                                    ref={isWanted(p) ? bringIntoView : undefined}
                                    className="py-4"
                                  >
                                    <h4>
                                      {placeName(p)}
                                      {isWanted(p) && (
                                        <span className="tag tag-on ml-2">Your stop</span>
                                      )}
                                    </h4>
                                    <p className="text-muted-foreground">{placeAddress(p)}</p>
                                    {renderPlaceActions(p, l.type)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </section>
                        );
                      })}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="overview" className="trip-tab">
                <p className="tab-note">Dates, travellers and notes, with tips for this place.</p>
                <div className="flex items-center justify-between gap-3">
                  <h2>The trip</h2>
                  <TripStatusBadge status={trip.status} />
                </div>
                <dl className="facts">
                  {facts
                    .filter(([, v]) => v)
                    .map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                </dl>
                {tripForm.notes && (
                  <section className="mt-6">
                    <h3>Notes</h3>
                    <p className="whitespace-pre-wrap">{tripForm.notes}</p>
                  </section>
                )}
                <Button
                  variant="outline"
                  className="mt-6"
                  onClick={() => {
                    setContext({ currentTripId: id, currentPage: "trip-detail" });
                    if (!isChatOpen) toggleChat();
                    void sendMessage(
                      `Generate a packing list for my trip to ${routeLine(trip) || trip.destination} and save it to this trip. ` +
                        `Check ${cities.length ? "each city's" : "the destination's"} weather for the trip dates first and tailor the list to it ` +
                        `(rain gear, warm layers, sun protection as appropriate).`,
                    );
                    // The packing page opens on this trip, where the list will land.
                    setLocation(`/app/packing?tripId=${id}`);
                  }}
                >
                  Have Atlas write a packing list
                </Button>

                <section className="mt-10">
                  <h2>Good to know</h2>
                  {hacks?.hacks?.length > 0 || hacks?.economicalAlternatives?.length > 0 ? (
                    <Tips
                      tips={hacks}
                      tripId={id!}
                      destination={cities.length ? cityToday(trip) : trip.destination}
                    />
                  ) : (
                    <div className="mt-2 text-muted-foreground" aria-live="polite">
                      {hacksLoading && <Still small label="Looking up tips" />}
                      {hacksLoading ? (
                        hacksTakingLong &&
                        "Still writing tips. This usually takes 10 to 30 seconds."
                      ) : hacksFailed ? (
                        <Failed what="Tips" onRetry={loadHacks} />
                      ) : (
                        "No tips for this trip yet."
                      )}
                    </div>
                  )}
                </section>

                <section className="mt-10">
                  <h2>Away from the crowds</h2>
                  <p className="mt-1 text-muted-foreground">
                    Atlas's suggestions, not live crowd numbers.
                  </p>
                  {quietPlaces?.spots?.length > 0 ? (
                    <ul className="rows mt-2">
                      {quietPlaces.spots.map((spot: any, i: number) => (
                        <li key={i} className="py-4">
                          <h3>{spot.name}</h3>
                          <p className="text-muted-foreground">{spot.address}</p>
                          <p className="mt-1">{spot.reason}</p>
                          <p className="mt-1 text-muted-foreground">
                            {[spot.type, spot.bestTime && `best ${spot.bestTime}`]
                              .filter(Boolean)
                              .join(", ")}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="mt-2 text-muted-foreground" aria-live="polite">
                      {quietLoading && <Still small label="Looking for quieter places" />}
                      {quietLoading ? (
                        quietTakingLong && "Still looking. This usually takes 10 to 30 seconds."
                      ) : quietFailed ? (
                        <Failed what="Quieter places" onRetry={loadQuiet} />
                      ) : (
                        "No quieter places found near here."
                      )}
                    </div>
                  )}
                </section>
              </TabsContent>
            </Tabs>

            {journalFailed && tripJournalEntries.length === 0 && (
              <section className="trip-tab no-print">
                <Failed what="This trip's journal" onRetry={loadJournal} testId="journal-failed" />
              </section>
            )}
            {tripJournalEntries.length > 0 && (
              <section className="trip-tab no-print">
                <div className="side-head border-t border-border pt-5">
                  <h2>Journal</h2>
                  <Link href="/app/journal" className="link">
                    All entries
                  </Link>
                </div>
                <ul className="rows">
                  {tripJournalEntries.slice(0, 3).map((entry) => (
                    <li key={entry.id}>
                      <Link
                        href={`/app/journal/${entry.id}`}
                        className="block py-4 hover:underline"
                      >
                        <h3>{entry.title}</h3>
                        <p className="line-clamp-2">{entry.content}</p>
                        <p className="text-muted-foreground">
                          {[
                            entry.location,
                            new Date(entry.createdAt!).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "long",
                            }),
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
                <RecapPanel
                  tripId={id!}
                  destination={trip.destination}
                  entryCount={tripJournalEntries.length}
                  onRecapSaved={() =>
                    queryClient.invalidateQueries({ queryKey: ["/api/v1/journal"] })
                  }
                  recapJournalEntry={tripJournalEntries.find((e) => e.isRecap === true)}
                />
              </section>
            )}
          </>
        )}
      </div>

      {canEditTrip && <CitiesDialog trip={trip} open={citiesOpen} onOpenChange={setCitiesOpen} />}

      <AlertDialog open={!!trimConfirm} onOpenChange={(open) => !open && setTrimConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {trimConfirm?.droppedDays} {trimConfirm?.droppedDays === 1 ? "day" : "days"}{" "}
              from the plan?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                <p>
                  A {trimConfirm?.newDays}-day trip has no room for these days. They'll be deleted
                  for good:
                </p>
                <ul className="mt-2 max-h-[40vh] overflow-y-auto font-semibold text-foreground">
                  {trip.itinerary
                    ?.filter((d) => (d.dayIndex ?? d.day - 1) >= (trimConfirm?.newDays ?? 0))
                    .map((d) => (
                      <li key={d.dayIndex ?? d.day}>
                        Day {d.day ?? (d.dayIndex ?? 0) + 1}, {d.activities?.length ?? 0}{" "}
                        {(d.activities?.length ?? 0) === 1 ? "stop" : "stops"}
                      </li>
                    ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmTrimAndSave}
              disabled={trimItineraryMutation.isPending || updateTripMutation.isPending}
            >
              {trimItineraryMutation.isPending ? "Removing" : "Remove and save"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this trip?</AlertDialogTitle>
            <AlertDialogDescription>
              {trip.destination} goes for good, with its plan, votes, budget and packing list.
              Everyone you invited loses it too.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={deleteTripMutation.isPending}>
              {deleteTripMutation.isPending ? "Deleting" : "Delete trip"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={shareDialogOpen} onOpenChange={setShareDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share a read-only copy</DialogTitle>
            <DialogDescription>
              Anyone with this link can read the plan. They can't vote or change it. To plan
              together, use Invite friends instead.
            </DialogDescription>
          </DialogHeader>
          {trip.isPublic && trip.shareId ? (
            <div className="space-y-3">
              <Input
                readOnly
                aria-label="Link to the read-only copy"
                value={`${window.location.origin}/share/${trip.shareId}`}
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="flex flex-wrap gap-3">
                <Button
                  onClick={async () => {
                    await navigator.clipboard.writeText(
                      `${window.location.origin}/share/${trip.shareId}`,
                    );
                    setLinkCopied(true);
                    setTimeout(() => setLinkCopied(false), 2000);
                  }}
                >
                  {linkCopied ? "Copied" : "Copy link"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => toggleShare(false)}
                  disabled={shareLoading}
                >
                  {shareLoading ? "Working" : "Stop sharing"}
                </Button>
              </div>
            </div>
          ) : (
            <Button onClick={() => toggleShare(true)} disabled={shareLoading} className="w-full">
              {shareLoading ? "Creating the link" : "Create the link"}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
