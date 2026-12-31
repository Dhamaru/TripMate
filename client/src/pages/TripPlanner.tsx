import { useState, useRef, useEffect } from "react";
import { guessHomeCurrency } from "@/lib/homeCurrency";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { fetchWeather } from "@/lib/weather";
import { safeParsePlan, isValidPlanLike } from "@/lib/planParser";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, Field, Still } from "@/components/page/PageParts";
import { DayName, Room, SpotTime, Stage, sortByTime } from "@/components/room/RoomParts";
import { PlannerMap } from "@/components/planner/PlannerMap";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, apiRequestJson, invalidateTrips, queryClient } from "@/lib/queryClient";
import { useLeaveGuard } from "@/hooks/useLeaveGuard";
import { planFromPlaces } from "@/lib/devicePlan";
import { isUnauthorizedError } from "@/lib/authUtils";
import { logError, logInfo } from "@/lib/logger";
import { useLocation } from "wouter";
import { useAuthStore, useTripStore } from "@/store";
import { usePlaceSuggestions, type PlaceSuggestion } from "@/hooks/usePlaceSuggestions";
import { useUserLocation } from "@/hooks/useUserLocation";
import { PlaceSearchDropdown, usePlaceSearchKeys } from "@/components/PlaceSearchDropdown";
import { ImportPlanPreview } from "@/components/ImportPlanPreview";
import { useTripFx } from "@/hooks/useTripFx";
import { readDraft } from "@/lib/draftStream";
import { needsPhoto, useTripPhoto } from "@/lib/tripPhoto";
import { usePlaceFacts } from "@/hooks/usePlaceFacts";
import { PlaceFacts } from "@/components/trip/PlaceFacts";
import { DraftSteps } from "@/components/planner/DraftSteps";
import type { DraftStage } from "@shared/draftStages";
import type { Trip } from "@/types/api.types";
import {
  applyCosts,
  checkBudget,
  isListedCity,
  ratesFor,
  roundBudget,
  suggestedBudget,
  type BudgetCheck,
  type CostInputs,
  type PlanCost,
} from "@shared/tripCost";
import { isFood } from "@shared/planned";
import { TRIP_STYLES } from "@shared/tripStyles";
import { cityLine, missingFares, routeLine, short, type Place } from "@shared/places";
import {
  PlacesEditor,
  newRow,
  placesProblem,
  toPlaces,
  type CityRow,
} from "@/components/trip/PlacesEditor";

const guessDefaultCurrency = guessHomeCurrency;

// The browser-locale guess above is wrong once a destination is picked; Nominatim's display_name ends in the real country, so read that instead of an extra geocode call.
const COUNTRY_NAME_CURRENCY: Record<string, string> = {
  india: "INR",
  "united states": "USD",
  "united states of america": "USD",
  "united kingdom": "GBP",
  australia: "AUD",
  canada: "CAD",
  japan: "JPY",
  china: "CNY",
  germany: "EUR",
  france: "EUR",
  spain: "EUR",
  italy: "EUR",
};

function currencyFromDisplayName(displayName?: string): string | undefined {
  if (!displayName) return undefined;
  const parts = displayName.split(",");
  const country = parts[parts.length - 1]?.trim().toLowerCase();
  return country ? COUNTRY_NAME_CURRENCY[country] : undefined;
}

const CURRENCY_FORMAT: Record<string, { symbol: string; locale: string }> = {
  INR: { symbol: "₹", locale: "en-IN" },
  USD: { symbol: "$", locale: "en-US" },
  EUR: { symbol: "€", locale: "de-DE" },
  GBP: { symbol: "£", locale: "en-GB" },
  AUD: { symbol: "A$", locale: "en-AU" },
  CAD: { symbol: "C$", locale: "en-CA" },
  JPY: { symbol: "¥", locale: "ja-JP" },
  CNY: { symbol: "¥", locale: "zh-CN" },
};

// Derives the trip's end date from a start date + day count — "5 days"
// starting on the 1st ends on the 5th (inclusive), not the 6th.
function computeEndDate(startDate: string, days: number): string | undefined {
  if (!startDate) return undefined;
  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return undefined;
  const end = new Date(start);
  end.setDate(end.getDate() + Math.max(1, days) - 1);
  return end.toISOString().slice(0, 10);
}

const MAX_PEOPLE = 50;
const wholeNumber = (v: string, max: number) =>
  Math.min(max, Math.max(1, Math.floor(Number(v)) || 1));

/** What was asked for when a draft was made; saving uses this, not later edits. */
interface Ask {
  origin: string;
  destination: string;
  days: number;
  people: number;
  budget?: number;
  currency: string;
  styles: string[];
  /** Two to five cities, in order. Then `destination` is the first and `days` is all of them. */
  places?: Place[];
  /** They want a draft even though the budget won't cover it. */
  anyway?: boolean;
}

interface DraftRequest {
  ask: Ask;
  /** "Try another draft": same details, and the current draft is worth keeping. */
  again?: boolean;
}

interface Draft {
  plan: any;
  ask: Ask;
}

const costInputsQuery = (t: Omit<Ask, "budget" | "styles" | "places" | "anyway">) => ({
  queryKey: ["cost-inputs", t.destination, t.origin, t.days, t.people, t.currency],
  queryFn: () =>
    apiRequestJson<CostInputs | null>(
      "GET",
      `/api/v1/trips/cost-inputs?${new URLSearchParams({
        destination: t.destination,
        origin: t.origin,
        days: String(t.days),
        people: String(t.people),
        currency: t.currency,
      })}`,
    ),
  staleTime: 10 * 60 * 1000,
  retry: false,
});

function formatMoney(amount: number, currency: string | undefined) {
  const fmt = CURRENCY_FORMAT[currency || "INR"] || CURRENCY_FORMAT.INR;
  return `${fmt.symbol}${Number(amount || 0).toLocaleString(fmt.locale)}`;
}

/** "8000-12000" as "₹8,000-₹12,000 (€80-€120)". */
function priceRange(range: unknown, fx: ReturnType<typeof useTripFx>) {
  const each = (show: (n: number) => string) =>
    String(range).replace(/[₹€$£¥฿]?\s?(\d[\d,]*(?:\.\d+)?)/g, (_, n) =>
      show(Number(n.replace(/,/g, ""))),
    );
  return each(fx.main) + (fx.rate && /\d/.test(String(range)) ? ` (${each(fx.beside)})` : "");
}

export default function TripPlanner() {
  const [, setLocation] = useLocation();
  const { user, isLoading: authLoading, isAuthenticated } = useAuthStore();
  const { createTrip } = useTripStore();
  const { toast } = useToast();
  // Only auto-sync currency to the picked destination's country while the
  // user hasn't deliberately chosen one themselves -- once they touch the
  // dropdown, that choice is final and must never be silently overridden.
  const currencyTouchedRef = useRef(false);

  // Blank fields hold a suggestion until the traveler types in them. Once they
  // have, that field is theirs and no suggestion may replace it.
  const [typed, setTyped] = useState({ origin: false, groupSize: false, budget: false });
  const [tripForm, setTripForm] = useState({
    origin: "",
    destination: "",
    budget: "",
    currency: guessDefaultCurrency(),
    days: "",
    startDate: "",
    groupSize: "",
    travelStyle: "",
    transportMode: "",
    isInternational: false,
    notes: "",
    cuisinePreferences: [] as string[],
    dietaryPreferences: [] as string[],
    /** Every city once there are two or more. Until then, the two fields above. */
    cities: [] as CityRow[],
  });
  const several = tripForm.cities.length > 1;
  const setCities = (cities: CityRow[]) => {
    setCityProblem("");
    setTripForm((prev) =>
      cities.length > 1
        ? { ...prev, cities }
        : { ...prev, cities: [], destination: cities[0].name, days: cities[0].days },
    );
  };
  const [cityProblem, setCityProblem] = useState("");

  // Prefill from the profile's saved preferences (client/src/pages/Profile.tsx)
  // the first time they become available — a per-trip edit here doesn't
  // change the profile default, it's just this trip's starting point.
  const prefilledPrefsRef = useRef(false);
  useEffect(() => {
    if (prefilledPrefsRef.current) return;
    const savedCuisine = (user as any)?.cuisinePreferences;
    const savedDiet = (user as any)?.dietaryPreferences;
    if (savedCuisine?.length || savedDiet?.length) {
      prefilledPrefsRef.current = true;
      setTripForm((prev) => ({
        ...prev,
        cuisinePreferences: savedCuisine || [],
        dietaryPreferences: savedDiet || [],
      }));
    }
  }, [user]);

  // Origin biases toward where the user actually is ("traveling from" —
  // their real location is the natural default). Destination is a plain
  // text-match place search with no bias, same as the Landing.tsx hero
  // search — "where do you want to go" has no sensible "near me" ranking.
  const userLocation = useUserLocation();
  const typeIn = (field: keyof typeof typed, value: string) => {
    setTyped((prev) => ({ ...prev, [field]: true }));
    setTripForm((prev) => ({ ...prev, [field]: value }));
  };
  const suggestIfBlank = (field: keyof typeof typed) => {
    if (!tripForm[field].trim()) setTyped((prev) => ({ ...prev, [field]: false }));
  };
  const [showOriginSuggestions, setShowOriginSuggestions] = useState(false);
  const [showDestSuggestions, setShowDestSuggestions] = useState(false);
  const { suggestions: originSuggestions, isLoading: originLoading } = usePlaceSuggestions(
    showOriginSuggestions ? tripForm.origin : "",
    userLocation,
    "city",
  );
  const { suggestions: destSuggestions, isLoading: destLoading } = usePlaceSuggestions(
    showDestSuggestions ? tripForm.destination : "",
    undefined,
    "city",
  );
  const selectOrigin = (place: PlaceSuggestion) => {
    const name = place.name || place.display_name?.split(",")[0] || "";
    typeIn("origin", name);
    setShowOriginSuggestions(false);
  };
  const selectDestination = (place: PlaceSuggestion) => {
    const name = place.name || place.display_name?.split(",")[0] || "";
    const matchedCurrency = currencyTouchedRef.current
      ? undefined
      : currencyFromDisplayName(place.display_name);
    setTripForm((prev) => ({
      ...prev,
      destination: name,
      ...(matchedCurrency ? { currency: matchedCurrency } : {}),
    }));
    setShowDestSuggestions(false);
  };
  const originKeys = usePlaceSearchKeys(
    originSuggestions,
    showOriginSuggestions,
    selectOrigin,
    () => setShowOriginSuggestions(false),
    originLoading,
  );
  const destKeys = usePlaceSearchKeys(
    destSuggestions,
    showDestSuggestions,
    selectDestination,
    () => setShowDestSuggestions(false),
    destLoading,
  );

  // Multi-select (e.g. cultural AND culinary); the "primary" style is the first selected.
  const [selectedStyles, setSelectedStyles] = useState<string[]>([]);
  function toggleStyle(id: string) {
    setSelectedStyles((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));
  }
  // Joins every selected style into one natural phrase for the AI prompt
  // ("cultural and culinary", "adventure, cultural and culinary") so the
  // itinerary generator blends all of them into the plan instead of only
  // ever seeing the first one picked.
  function styleNamesPhrase(ids: string[]): string {
    const names = ids.filter((id) => TRIP_STYLES.some((s) => s.id === id));
    if (names.length === 0) return "mixed";
    if (names.length === 1) return names[0];
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
  const [selectedPackingItems, setSelectedPackingItems] = useState<string[]>([]);
  // "Import My Plan" mode
  const [planMode, setPlanMode] = useState<"ai" | "import">("ai");
  const [importForm, setImportForm] = useState({
    scheduleText: "",
    startDate: "",
    groupSize: "",
    budget: "",
    currency: guessDefaultCurrency(),
  });
  const [isParsing, setIsParsing] = useState(false);
  const importSaved = useRef(false);
  // Persistent inline errors for the Import form — the toast the old
  // validation showed for a couple of these cases disappears after a few
  // seconds with no lasting indicator of which field to fix, same gap the
  // AI-plan form's submitErrors above was already built to close.
  const [importErrors, setImportErrors] = useState<Record<string, string>>({});
  const dropImportError = (field: string) => setImportErrors(({ [field]: _gone, ...rest }) => rest);
  // The draft on screen. It stays until a new one has loaded.
  const [draft, setDraft] = useState<Draft | null>(null);
  // With a draft on screen the form folds away until it's asked for.
  const [editing, setEditing] = useState(false);
  // The last budget that couldn't cover the trip, and the trip it was for.
  const [tooLow, setTooLow] = useState<{ check: BudgetCheck; ask: Ask } | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const saved = useLeaveGuard(!!draft, {
    title: draft ? `Leave your ${draft.ask.destination} draft?` : "Leave this draft?",
    body: "It isn't saved, so it will be lost.",
    yes: "Leave it",
    no: "Stay here",
  });

  const homeCity = String((user as any)?.homeCity || "").trim();
  const origin = typed.origin ? tripForm.origin : homeCity;
  const groupSize = typed.groupSize ? tripForm.groupSize : "1";
  const trip: Omit<Ask, "budget" | "styles" | "anyway"> = {
    origin: origin.trim(),
    ...(several
      ? {
          destination: tripForm.cities[0].name.trim(),
          days: wholeNumber(
            String(tripForm.cities.reduce((n, r) => n + (Math.floor(Number(r.days)) || 0), 0)),
            365,
          ),
          places: toPlaces(tripForm.cities),
        }
      : {
          destination: tripForm.destination.trim(),
          days: wholeNumber(tripForm.days, 365),
        }),
    people: wholeNumber(groupSize, MAX_PEOPLE),
    currency: tripForm.currency || "INR",
  };
  // Wait for a pause in typing before asking the server about a place.
  const tripKey = JSON.stringify(trip);
  const [settledKey, setSettledKey] = useState(tripKey);
  useEffect(() => {
    const t = setTimeout(() => setSettledKey(tripKey), 600);
    return () => clearTimeout(t);
  }, [tripKey]);
  const settled: typeof trip = JSON.parse(settledKey);
  const { costInputs, pricesFailed, suggestion } = useQueries({
    // One per city. The way there and back is in the first one's.
    queries: (settled.places ?? [settled]).map((p, i) => ({
      ...costInputsQuery({
        ...settled,
        ...("name" in p
          ? { destination: p.name, days: p.days, origin: i ? "" : settled.origin }
          : {}),
      }),
      enabled:
        planMode === "ai" &&
        (settled.places ? placesProblem(tripForm.cities) === "" : !!tripForm.days) &&
        ("name" in p ? p.name : settled.destination).length >= 3,
    })),
    combine: (all) => {
      const inputs = all.map((q) => q.data);
      return {
        costInputs: inputs.some((c) => c === null) ? null : inputs[0],
        pricesFailed: all.some((q) => q.isError),
        suggestion: inputs.every(Boolean)
          ? roundBudget(
              inputs.reduce(
                (n, c, i) =>
                  n +
                  suggestedBudget({
                    ...c!,
                    nights: i < inputs.length - 1 ? settled.places![i].days : undefined,
                  }) +
                  (settled.places?.[i].fare ?? 0),
                0,
              ),
            )
          : undefined,
      };
    },
  });
  const suggested = settledKey === tripKey ? suggestion : undefined;
  const budget = typed.budget ? tripForm.budget : suggested ? String(suggested) : "";
  // The parsed plan, shown via ImportPlanPreview for review before it
  // becomes a real trip. null = still on the paste-your-schedule form.
  const [importPreview, setImportPreview] = useState<any>(null);

  // Keep what was typed through a refresh, or having to sign in again.
  const formKey = `trip-form:${(user as any)?.id ?? ""}`;
  const restored = useRef(false);
  useEffect(() => {
    if (!restored.current) {
      if (!user) return;
      restored.current = true;
      try {
        const kept = JSON.parse(sessionStorage.getItem(formKey) || "null");
        if (!kept) return;
        prefilledPrefsRef.current = true;
        currencyTouchedRef.current = kept.currencyTouched;
        setTyped(kept.typed);
        setSelectedStyles(kept.styles);
        setTripForm((prev) => ({
          ...prev,
          ...kept.form,
          // A place in the link is what they asked for just now.
          ...(new URLSearchParams(location.search).get("destination")
            ? { destination: prev.destination, cities: [] }
            : {}),
        }));
      } catch {
        // Nothing kept, or not readable: start fresh.
      }
      return;
    }
    try {
      sessionStorage.setItem(
        formKey,
        JSON.stringify({
          form: tripForm,
          typed,
          styles: selectedStyles,
          currencyTouched: currencyTouchedRef.current,
        }),
      );
    } catch {
      // Storage is off or full; the form still works.
    }
  }, [user, formKey, tripForm, typed, selectedStyles]);

  // Prefill from ?destination=&style= query params (e.g. landing page hero search)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const destination = params.get("destination");
    const style = params.get("style");
    if (destination) setTripForm((prev) => ({ ...prev, destination }));
    if (style && TRIP_STYLES.some((s) => s.id === style)) setSelectedStyles([style]);
  }, []);

  // Redirect if not authenticated
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      toast({
        title: "Sign in again",
        description: "Your session ended.",
        variant: "destructive",
      });
      setTimeout(() => {
        setLocation("/signin");
      }, 500);
      return;
    }
  }, [isAuthenticated, authLoading, toast]);

  const createTripMutation = useMutation({
    mutationFn: async ({ toPack = [], ...tripData }: any) => {
      const trip: any = await createTrip(tripData);
      // The trip is saved by now, so a failed list is only reported.
      const packed =
        !toPack.length ||
        (await apiRequest("POST", "/api/v1/packing-lists", {
          tripId: trip.id,
          name: `${trip.destination || tripData.destination} Packing List`,
          items: toPack.map((name: string) => ({ name, category: "From your plan" })),
        }).then(
          (res) => res.ok,
          () => false,
        ));
      return { trip, packed };
    },
    onSuccess: async ({ trip, packed }) => {
      invalidateTrips();
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });

      toast(
        packed
          ? { title: "Trip saved", description: "Now invite your friends to vote on it." }
          : {
              title: "Trip saved, without its packing list",
              description: "Add what you picked on the Packing page.",
            },
      );

      const targetId = trip.id;
      if (targetId) {
        saved();
        sessionStorage.removeItem(formKey);
        setLocation(`/app/trips/${targetId}`);
      }
    },
    onError: (error: any) => {
      console.error("Trip creation error:", error);
      const errorMessage = error?.message || "Failed to create trip. Please try again.";
      toast({
        title: "Your trip didn't save",
        description: errorMessage,
        variant: "destructive",
      });
    },
  });

  const handleImportSchedule = async (e: React.FormEvent) => {
    e.preventDefault();

    // Mirrors parseScheduleSchema (server/schemas/trip.schemas.ts) so a
    // request that would just get rejected by the server never leaves
    // the browser — same checks, immediate feedback, no round trip.
    const errors: Record<string, string> = {};
    const trimmedSchedule = importForm.scheduleText.trim();
    if (trimmedSchedule.length < 20) {
      errors.scheduleText = "Tell us a bit more: at least 20 characters.";
    } else if (!/[A-Z][a-zA-Z]{2,}/.test(trimmedSchedule)) {
      errors.scheduleText =
        "We couldn't find a place name. Add the cities or spots you're visiting.";
    }
    if (!importForm.groupSize) {
      errors.groupSize = "Choose how many people are going.";
    }
    if (importForm.startDate) {
      const chosen = new Date(importForm.startDate);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (chosen < today) {
        errors.startDate = "Start date can't be in the past.";
      }
    }
    if (Object.keys(errors).length > 0) {
      setImportErrors(errors);
      return;
    }
    setImportErrors({});

    setIsParsing(true);
    importSaved.current = false;
    try {
      const res = await apiRequest("POST", "/api/v1/trips/parse-schedule", {
        scheduleText: importForm.scheduleText,
        startDate: importForm.startDate || undefined,
        groupSize: parseInt(importForm.groupSize) || 1,
        budget: importForm.budget ? parseFloat(importForm.budget) : undefined,
        currency: importForm.currency || "INR",
        dietaryPreferences: tripForm.dietaryPreferences,
      });
      const parsed = await res.json().catch(() => null);

      if (!res.ok) {
        // Server-side validation/rate-limit rejection — surface the real
        // reason (errorHandler.middleware.ts's shape: { error: string })
        // instead of the generic "check the format" message, which was
        // shown for every failure regardless of cause.
        toast({
          title: res.status === 429 ? "One moment" : "We couldn't read that",
          description: parsed?.error || "Check the text and try again.",
          variant: "destructive",
        });
        return;
      }
      if (!parsed || !parsed.itinerary) {
        toast({
          title: "We couldn't read that plan",
          description: "Try one line per day, with place names.",
          variant: "destructive",
        });
        return;
      }

      // Review before creating — matches the "Let AI Plan" mode's own
      // Save-Trip-after-review pattern (line ~1560) rather than
      // auto-creating the trip the instant the parse succeeds, with no
      // chance to see what the AI actually understood from the pasted
      // text before it becomes a real trip.
      setImportPreview(parsed);
    } catch (err: any) {
      console.error("[ImportSchedule] Error:", err);
      toast({
        title: "We couldn't read that plan",
        description: "Check your connection and try again.",
        variant: "destructive",
      });
    } finally {
      setIsParsing(false);
    }
  };

  // Builds the actual createTrip payload from a parsed plan — split out
  // from handleImportSchedule since it now runs at confirm-time (after
  // the preview), not immediately on parse success.
  const buildImportTripData = (parsed: any) => ({
    origin:
      importForm.scheduleText
        .match(/from\s+([A-Za-z ]+)/i)?.[1]
        ?.split(" to ")[0]
        ?.trim() || "",
    destination: parsed.destination || "Multi-city Trip",
    budget: importForm.budget ? parseFloat(importForm.budget) : undefined,
    days: parsed.days || parsed.itinerary.length,
    groupSize: parseInt(importForm.groupSize) || 1,
    travelStyle: "standard" as const,
    currency: importForm.currency || "INR",
    dietaryPreferences: tripForm.dietaryPreferences,
    status: "planning" as const,
    startDate: parsed.startDate
      ? new Date(parsed.startDate)
      : importForm.startDate
        ? new Date(importForm.startDate)
        : undefined,
    notes: parsed.notes || "",
    // Spread ...day first so the enrichment pass's day-level fields
    // (theme, location, wakeUpTime, headlineExperience,
    // departureReminder, dayBudget, weatherNote) survive — the explicit
    // fields after override only what needs a real transform
    // (dayIndex/day/date), not a full field rename.
    itinerary: parsed.itinerary.map((day: any, idx: number) => ({
      ...day,
      dayIndex: idx,
      day: day.day || idx + 1,
      date: day.date ? new Date(day.date) : undefined,
      activities: (day.activities || []).map((act: any) => ({
        ...act,
        title: act.title || "Activity",
        address: act.address || act.to || act.from || "",
      })),
    })),
  });

  const handleConfirmImportTrip = () => {
    if (!importPreview) return;
    createTripMutation.mutate(buildImportTripData(importPreview));
  };

  const handleCancelImportPreview = () => {
    setImportPreview(null);
    importSaved.current = false;
  };

  const makeDraft = async ({ ask, again }: DraftRequest, signal: AbortSignal): Promise<any> => {
    const { origin, destination: dest, days, people: persons, currency } = ask;
    const typeOfTrip = styleNamesPhrase(ask.styles);
    const travelMedium: string = tripForm.transportMode || "road";

    // Offline we still know our own cities, just not the way there.
    // Several cities are checked as a whole, on the server.
    const inputs = ask.places
      ? null
      : await queryClient
          .fetchQuery(costInputsQuery(ask))
          .catch(() =>
            isListedCity(dest) && currency === "INR"
              ? { destination: dest, days, people: persons, currency, fx: 1, fares: null }
              : null,
          );
    const costs: CostInputs | null = inputs && { ...inputs, budget: ask.budget };
    const check = costs && checkBudget(costs);
    if (check && !check.fits && !ask.anyway) return { error: "budget_too_low", ...check };

    const payload = {
      origin,
      destination: dest,
      days,
      persons,
      budget: ask.budget,
      currency,
      typeOfTrip,
      travelMedium,
      preferences: tripForm.notes || "",
      cuisinePreferences: tripForm.cuisinePreferences,
      dietaryPreferences: tripForm.dietaryPreferences,
      places: ask.places,
      fresh: !!again,
      anyway: !!ask.anyway,
      stages: true,
    };

    const send = (url: string) => apiRequest("POST", url, payload, undefined, signal);

    const trySafeParse = (obj: any) => safeParsePlan(obj);

    if (again) {
      // Only a real new draft may replace the one on screen: no quick stand-ins.
      const res = await send("/api/v1/trips/generate-itinerary");
      const json = await readDraft(res, setStage).catch(() => null);
      if (!res.ok) throw new Error(`${res.status}: ${json?.error || ""}`);
      if (json?.error === "budget_too_low") return json;
      const standIn = json?.planner !== "main" && draft?.plan.planner === "main";
      if (!isValidPlanLike(json) || standIn) throw new Error("no_new_draft");
      return json;
    }

    // True when a planner looked and found nowhere real, so asking again is no use.
    let nothingFound = false;
    try {
      const res = await send("/api/v1/trips/generate-itinerary");
      if (res.ok) {
        const json = await readDraft(res, setStage).catch(() => null);
        const parsed = trySafeParse(json);
        if (parsed?.error === "budget_too_low") return parsed;
        if (parsed && isValidPlanLike(parsed)) return parsed;
        nothingFound = parsed?.error === "no_places";
        throw new Error("parse_failed");
      }
    } catch (err) {
      // Falls through to the /api/tools/planTrip retry below, then to the
      // client-side itinerary builder — this was a bare empty catch, so a
      // real production failure here (network error, bad JSON, a plan
      // shape mismatch) left zero trace to debug from.
      signal.throwIfAborted();
      logInfo("[TripPlanner] Primary itinerary generation failed, trying fallback", {
        error: String(err),
      });
    }

    try {
      const res2 = nothingFound || ask.places ? null : await send("/api/tools/planTrip");
      if (res2?.ok) {
        let data2: any = null;
        try {
          data2 = await res2.json();
        } catch {}
        const parsed3 = trySafeParse(data2);
        if (parsed3?.error === "budget_too_low") return parsed3;
        if (parsed3 && isValidPlanLike(parsed3)) return parsed3;
        nothingFound = parsed3?.error === "no_places";
      }
    } catch (err) {
      signal.throwIfAborted();
      logError(
        "[TripPlanner] Fallback itinerary generation also failed, using client-side builder",
        { error: String(err) },
      );
    }
    signal.throwIfAborted();
    const fetchItems = async (q: string) => {
      try {
        const r = await apiRequest(
          "GET",
          `/api/v1/places/search?query=${encodeURIComponent(q)}&pageSize=50`,
          undefined,
          undefined,
          signal,
        );
        const j = await r.json().catch(() => ({}));
        const arr = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : [];
        return arr
          .map((i: any) => {
            const rawAddr = [i.road, i.city, i.country, i.postcode].filter(Boolean).join(", ");
            const lat = Number(i.lat ?? i.location?.lat ?? i.geometry?.location?.lat);
            const lon = Number(
              i.lon ?? i.location?.lng ?? i.location?.lon ?? i.geometry?.location?.lng,
            );
            return {
              name: String(i.name || i.name_en || i.name_local || i.display_name || ""),
              address:
                i.address ||
                rawAddr ||
                String(i.display_name || i.formatted_address || "")
                  .split(",")
                  .slice(0, 3)
                  .join(", "),
              lat,
              lon,
              display: String(i.display_name || i.formatted_address || ""),
            };
          })
          .filter(
            (x: any) => x.name && Number.isFinite(x.lat) && Number.isFinite(x.lon) && x.lat !== 0,
          );
      } catch {
        return [];
      }
    };
    const planFor = async (city: string, length: number) => {
      const [sights, eats] = await Promise.all([
        fetchItems(`${city} tourist attractions`),
        fetchItems(`${city} restaurants`),
      ]);
      return planFromPlaces(sights, eats, length);
    };
    const cities = await Promise.all(
      (ask.places ?? [{ name: dest, days }]).map(async (p) => ({
        ...p,
        found: await planFor(p.name, p.days),
      })),
    );
    const found = !ask.places
      ? cities[0].found
      : cities.some((c) => c.found) && {
          itinerary: cities
            .flatMap((c) =>
              Array.from({ length: c.days }, (_, i) => c.found?.itinerary[i] ?? { activities: [] }),
            )
            .map((day, i) => ({ ...day, day: i + 1, dayIndex: i })),
          fewPlaces: cities.some((c) => (c.found as any)?.fewPlaces) || undefined,
          undrafted: cities.filter((c) => !c.found).map((c) => short(c.name)),
        };
    // Only the server saying so means there's nothing there; otherwise it's us.
    if (!found) throw new Error(nothingFound ? "no_places" : "draft_failed");
    // Generate contextual packing list based on trip details
    const basePackingList = ["Phone Charger", "Toothbrush", "First Aid Kit", "Travel Documents"];
    let packingList = [...basePackingList];

    // One city abroad is enough to need these. When the lookup can't say, they stay
    // on a trip through several cities, and a trip to one place goes without, as before.
    const stopovers = (ask.places ?? [{ name: dest }]).map((p) => p.name);
    const codes = await Promise.all(
      stopovers.map((name) =>
        apiRequestJson<any[]>("GET", `/api/v1/geocode?q=${encodeURIComponent(name)}`)
          .then((found) => String(found?.[0]?.address?.country_code ?? "").toUpperCase())
          .catch(() => ""),
      ),
    );
    if (codes.some((code) => (code || (ask.places ? "" : "IN")) !== "IN")) {
      packingList.push("Passport", "Visa Documents", "Travel Adapter");
    }

    // Add weather-based items
    for (const name of stopovers) {
      const weatherData = await fetchWeather(name).catch(() => null);
      if (!weatherData) continue;
      const temp = Number(weatherData?.current?.temperature ?? 22);
      const cond = String(weatherData?.current?.condition || "").toLowerCase();
      const hum = Number(weatherData?.current?.humidity ?? 60);

      if (cond.includes("rain")) {
        packingList.push("Umbrella", "Raincoat", "Waterproof Shoes", "Extra Socks");
      }
      if (cond.includes("snow") || temp <= 15) {
        packingList.push("Warm Jacket", "Thermal Wear", "Gloves", "Scarf", "Beanie");
      }
      if (cond.includes("sun") || temp >= 28) {
        packingList.push("Sunscreen", "Sunglasses", "Hat", "Light Clothing", "Water Bottle");
      }
      if (hum >= 70) {
        packingList.push("Mosquito Repellent", "Anti-chafing Powder");
      }
    }

    // Add transport-specific items
    if (travelMedium === "flight") {
      packingList.push("Neck Pillow", "Eye Mask", "Earplugs", "Power Bank");
    } else if (travelMedium === "train") {
      packingList.push("Travel Pillow", "Snacks", "Water Bottle");
    } else if (travelMedium === "bus") {
      packingList.push("Travel Blanket", "Snacks");
    } else if (travelMedium === "car") {
      packingList.push("Roadside Kit", "Car Documents");
    }

    // Add trip-type specific items
    if (typeOfTrip === "adventure") {
      packingList.push("Comfortable Shoes", "Backpack", "Energy Bars");
    } else if (typeOfTrip === "relaxed") {
      packingList.push("Comfortable Clothes", "Book or E-reader");
    } else if (typeOfTrip === "culinary") {
      packingList.push("Digestive Medicine", "Wet Wipes");
    }

    // Remove duplicates and limit to reasonable number
    packingList = [...new Set(packingList)].slice(0, 15);

    const devicePlan = {
      planner: "device",
      destination: dest,
      days,
      persons,
      currency,
      ...found,
      packingList,
      safetyTips: [
        "Keep copies of documents",
        "Use registered taxis",
        "Stay aware in crowded areas",
      ],
    };
    return applyCosts(devicePlan, costs);
  };

  // Every step the server has named for this draft, in order.
  const [stages, setStages] = useState<DraftStage[]>([]);
  const stage = stages[stages.length - 1] ?? null;
  const setStage = (s: DraftStage) => setStages((had) => [...had, s]);
  const cancelDraft = useRef<() => void>(() => {});
  useEffect(() => () => cancelDraft.current(), []);

  const planTripMutation = useMutation({
    mutationFn: (request: DraftRequest): Promise<any> => {
      // Cancelling frees the page at once and drops the request, which stops the draft
      // on the server too.
      const stop = new AbortController();
      setStages([]);
      cancelDraft.current = () => stop.abort();
      const cancelled = new Promise<never>((_, reject) =>
        stop.signal.addEventListener("abort", () => reject(new Error("cancelled"))),
      );
      return Promise.race([makeDraft(request, stop.signal), cancelled]);
    },
    onSuccess: (plan, { ask }) => {
      if (plan.error) {
        setTooLow({ check: plan, ask });
        setEditing(true);
        return;
      }
      setDraft({ plan, ask });
      setTooLow(null);
      setEditing(false);
      setSelectedPackingItems((plan.packingList || []).map(String));
    },
    onError: (error, { again }) => {
      if (isUnauthorizedError(error)) {
        toast({
          title: "Sign in again",
          description: "Your session ended.",
          variant: "destructive",
        });
        setTimeout(() => {
          setLocation("/signin");
        }, 500);
        return;
      }
      const msg = String((error as any)?.message || "");
      if (msg === "cancelled") return;
      if (/^400:/.test(msg)) {
        const desc =
          msg.split(":").slice(1).join(":").trim() ||
          "Invalid input. Please review the form and try again.";
        toast({ title: "Check the details", description: desc, variant: "destructive" });
        return;
      }
      if (/^429:/.test(msg)) {
        const desc =
          msg.split(":").slice(1).join(":").trim() ||
          "Too many requests. Please wait a moment and try again.";
        toast({ title: "One moment", description: desc, variant: "destructive" });
        return;
      }
      if (msg === "no_places") {
        toast({
          title: "We couldn't find real places there",
          description: "Check the spelling, or try the nearest bigger town.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: again ? "No new draft this time" : "The draft didn't come through",
        description: again
          ? "Your draft is still here. Try again in a minute."
          : "Your details are still here. Try again.",
        variant: "destructive",
      });
    },
  });

  const askFor = (changes: Partial<Ask> = {}): Ask => ({
    ...trip,
    // A suggestion is left for the planner to work out again, the same way.
    budget: typed.budget && Number(budget) > 0 ? Number(budget) : undefined,
    styles: selectedStyles,
    ...changes,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const wrong = several ? placesProblem(tripForm.cities) : "";
    setCityProblem(wrong);
    if (wrong) return;
    setTooLow(null);
    planTripMutation.mutate({ ask: askFor() });
  };

  // From the "won't cover it" notice: they chose the new number, so it's theirs.
  const draftWithDays = (days: number) => {
    setTripForm((prev) => ({ ...prev, days: String(days) }));
    setTooLow(null);
    planTripMutation.mutate({ ask: { ...tooLow!.ask, days } });
  };
  const draftWithBudget = (amount: number) => {
    typeIn("budget", String(amount));
    setTooLow(null);
    planTripMutation.mutate({ ask: { ...tooLow!.ask, budget: amount } });
  };

  const draftAnyway = () => {
    setTooLow(null);
    planTripMutation.mutate({ ask: { ...tooLow!.ask, anyway: true } });
  };

  const savePlan = () => {
    if (!draft) return;
    const { plan: planData, ask } = draft;
    const styleMap: Record<string, string> = {
      adventure: "adventure",
      relaxed: "relaxed",
      cultural: "cultural",
      culinary: "culinary",
    };
    createTripMutation.mutate({
      origin: ask.origin,
      destination: ask.destination,
      places: ask.places,
      currency: ask.currency,
      budget: planData.cost?.budget ?? ask.budget ?? 0,
      days: ask.days,
      startDate: tripForm.startDate || undefined,
      endDate: computeEndDate(tripForm.startDate, ask.days),
      groupSize: ask.people,
      travelStyle: styleMap[ask.styles[0]] || "standard",
      ...(ask.styles.length > 0
        ? {
            travelStyles: ask.styles.map((id) => styleMap[id]).filter(Boolean),
          }
        : {}),
      // So the trip's own getting-there estimate prices the same way of going.
      transportMode: tripForm.transportMode || planData.cost?.gettingThereBy || undefined,
      isInternational: !!tripForm.isInternational,
      status: "planning" as const,
      notes: tripForm.notes,
      cuisinePreferences: tripForm.cuisinePreferences,
      dietaryPreferences: tripForm.dietaryPreferences,
      itinerary: Array.isArray(planData?.itinerary)
        ? planData.itinerary.map((day: any, idx: number) => ({
            ...day,
            dayIndex: typeof day.dayIndex === "number" ? day.dayIndex : idx,
            day: day.day || idx + 1,
            activities: Array.isArray(day.activities)
              ? day.activities.map((act: any) => ({
                  ...act,
                  title: act.placeName || act.title || "Activity",
                }))
              : [],
          }))
        : [],
      costBreakdown: planData?.costBreakdown,
      toPack: selectedPackingItems,
    });
  };

  const drafting = planTripMutation.isPending;
  const draftingAgain = drafting && !!planTripMutation.variables?.again;
  // A first draft, or one with new details, takes over the page while it loads.
  const planning = drafting && !draftingAgain;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!drafting) return;
    const t = setTimeout(() => setSlow(true), 45_000);
    return () => clearTimeout(t);
  }, [drafting]);

  // From the moment they ask, the place itself is on screen: photo and facts.
  const asked = planTripMutation.variables?.ask.destination ?? "";
  const { data: found } = useQuery<Pick<Trip, "imageUrl" | "imageCaption" | "imageCredit">>({
    queryKey: ["trip-photo", asked],
    queryFn: () =>
      apiRequestJson("GET", `/api/v1/places/trip-photo?destination=${encodeURIComponent(asked)}`),
    enabled: planning && needsPhoto({ destination: asked }),
    retry: false,
    staleTime: Infinity,
  });
  const image = useTripPhoto(asked, found);
  const facts = usePlaceFacts(asked, planning);

  // The buttons are at the end of a long page: whenever the page swaps to a new
  // draft, the form, the wait or the budget notice, start from the top of it.
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) firstView.current = false;
    // The map on the poster shows the wait, so start above the title.
    else if (planning) window.scrollTo(0, 0);
    else
      (
        document.querySelector('[data-testid="budget-too-low"]') ?? titleRef.current
      )?.scrollIntoView({ block: "start" });
  }, [draft, editing, tooLow, planning]);
  const fx = useTripFx(
    (planMode === "import" ? importPreview?.destination : draft?.ask.destination) ?? "",
    planMode === "import" ? importForm.currency : draft?.ask.currency,
  );

  if (authLoading) {
    return (
      <div className="page">
        <Still label="Getting your planner ready" />
      </div>
    );
  }

  const plan = draft?.plan;
  const cost: PlanCost | undefined = plan?.cost;
  const showDraft = !!draft && !editing && !planning;
  const place = (planMode === "import" ? importPreview?.destination : trip.destination) || "";
  const dayCount =
    planMode === "import"
      ? Number(importPreview?.days)
      : several
        ? trip.days
        : Number(tripForm.days);
  return (
    <Room>
      {/* The poster sets whatever place you type. */}
      <Stage
        destination={place || "Where next?"}
        compact
        heading="h2"
        image={asked && place === asked && (planning || showDraft) ? image : undefined}
        top={
          <PlannerMap
            place={place}
            origin={planMode === "ai" ? origin : ""}
            days={dayCount || 0}
            people={planMode === "ai" ? Number(groupSize) : 0}
            drafting={planning}
            stage={stage}
            drafted={showDraft || (planMode === "import" && !!importPreview)}
          />
        }
      >
        <p className="stage-line">
          {place ? "Your next trip" : "Pick a place and it goes up here."}
          {planMode === "ai" && several && <span>{routeLine(trip)}</span>}
          {place && dayCount > 0 && (
            <span>
              {[
                `${dayCount} ${dayCount === 1 ? "day" : "days"}`,
                planMode === "ai" && origin && `from ${origin}`,
              ]
                .filter(Boolean)
                .join(" ")}
            </span>
          )}
        </p>
      </Stage>

      <div className="room-main side">
        <h1 ref={titleRef} className="side-title scroll-mt-24" data-testid="planner-title">
          {showDraft && planMode === "ai"
            ? "Your draft plan"
            : planning
              ? `Planning ${asked.split(",")[0]}`
              : "Plan a trip"}
        </h1>
        {/* Nothing to choose while it is being drafted, so the news comes first. */}
        {!planning && (
          <>
            <p className="mt-3 max-w-[48ch]" data-testid="planner-description">
              {showDraft && planMode === "ai"
                ? "Look it over, then save it at the end. You and your friends can change every stop afterwards."
                : "Give the basics and Atlas drafts a day-by-day plan. You can change every stop afterwards."}
            </p>

            <div className="tabline mt-6" role="group" aria-label="How to start">
              <button
                type="button"
                aria-pressed={planMode === "ai"}
                onClick={() => setPlanMode("ai")}
              >
                Draft it for me
              </button>
              <button
                type="button"
                aria-pressed={planMode === "import"}
                onClick={() => setPlanMode("import")}
              >
                I have a plan
              </button>
            </div>
          </>
        )}

        {planMode === "import" && importPreview && (
          <ImportPlanPreview
            plan={importPreview}
            money={fx.both}
            isCreating={createTripMutation.isPending}
            onChange={setImportPreview}
            onConfirm={handleConfirmImportTrip}
            onCancel={handleCancelImportPreview}
          />
        )}

        {planMode === "import" && !importPreview && (
          <form onSubmit={handleImportSchedule} className="grid gap-5 pt-6">
            <Field
              id="import-schedule"
              label="Paste your plan"
              hint="A message, a list, notes from the group chat: any plain text works."
              error={importErrors.scheduleText}
            >
              <Textarea
                id="import-schedule"
                placeholder={
                  "Day 1: Mumbai to Goa, morning flight\nDay 2: Baga Beach, then Fort Aguada\nDay 3: Old Goa churches, spice farm"
                }
                value={importForm.scheduleText}
                aria-invalid={!!importErrors.scheduleText}
                onChange={(e) => {
                  setImportForm((prev) => ({ ...prev, scheduleText: e.target.value }));
                  dropImportError("scheduleText");
                }}
                rows={8}
                required
              />
            </Field>
            <div className="trip-form-pair">
              <Field id="import-group-size" label="How many of you?" error={importErrors.groupSize}>
                <GroupSizeSelect
                  id="import-group-size"
                  value={importForm.groupSize}
                  invalid={!!importErrors.groupSize}
                  options={[...GROUP_SIZES, ["15", "10 to 20 people"], ["30", "More than 20"]]}
                  onChange={(groupSize) => {
                    setImportForm((prev) => ({ ...prev, groupSize }));
                    dropImportError("groupSize");
                  }}
                />
              </Field>
              <Field
                id="import-start-date"
                label="Start date (optional)"
                error={importErrors.startDate}
              >
                <Input
                  id="import-start-date"
                  type="date"
                  value={importForm.startDate}
                  aria-invalid={!!importErrors.startDate}
                  onChange={(e) => {
                    setImportForm((prev) => ({ ...prev, startDate: e.target.value }));
                    dropImportError("startDate");
                  }}
                />
              </Field>
            </div>
            <Field id="import-budget" label="Budget for the trip (optional)">
              <div className="flex gap-3">
                <CurrencySelect
                  value={importForm.currency}
                  onChange={(currency) => setImportForm((prev) => ({ ...prev, currency }))}
                />
                <Input
                  id="import-budget"
                  type="number"
                  inputMode="numeric"
                  placeholder="Amount"
                  value={importForm.budget}
                  onChange={(e) => setImportForm((prev) => ({ ...prev, budget: e.target.value }))}
                  min="0"
                />
              </div>
            </Field>
            <Button type="submit" size="lg" disabled={isParsing}>
              {isParsing ? "Reading your plan" : "Read my plan"}
            </Button>
          </form>
        )}

        {planMode === "ai" && planning && (
          <div className="py-6" data-testid="drafting">
            {planTripMutation.variables && (
              <DraftSteps
                ask={{
                  ...planTripMutation.variables.ask,
                  route: routeLine(planTripMutation.variables.ask) || undefined,
                }}
                seen={stages}
              />
            )}
            <div className="mt-8">
              <PlaceFacts facts={facts} />
            </div>
          </div>
        )}
        {/* Straight inside the page column, so it can stay above the tab bar. */}
        {planMode === "ai" && planning && (
          <div className="save-bar">
            <span>Cancelling keeps your details.</span>
            <Button
              variant="outline"
              onClick={() => cancelDraft.current()}
              data-testid="button-cancel-draft"
            >
              Cancel
            </Button>
          </div>
        )}

        {planMode === "ai" && tooLow && !drafting && (
          <TooLow
            check={tooLow.check}
            ask={tooLow.ask}
            onDays={draftWithDays}
            onBudget={draftWithBudget}
            onAnyway={draftAnyway}
          />
        )}

        {planMode === "ai" && !planning && !showDraft && (
          <form
            onSubmit={handleSubmit}
            className="grid gap-5 pt-6"
            data-testid="trip-planning-form"
          >
            {several && (
              <fieldset>
                <legend className="mb-3 font-semibold">Where to, in order?</legend>
                <PlacesEditor
                  rows={tripForm.cities}
                  onChange={setCities}
                  currency={trip.currency}
                  people={trip.people}
                />
                {cityProblem && (
                  <p role="alert" className="mt-3 font-semibold" data-testid="cities-problem">
                    {cityProblem}
                  </p>
                )}
              </fieldset>
            )}
            <div className="trip-form-pair">
              {!several && (
                <Field id="plan-destination" label="Where to?">
                  <div className="relative">
                    <Input
                      id="plan-destination"
                      type="text"
                      autoComplete="off"
                      placeholder="City or region"
                      value={tripForm.destination}
                      onChange={(e) => {
                        setTripForm((prev) => ({ ...prev, destination: e.target.value }));
                        setShowDestSuggestions(e.target.value.trim().length >= 3);
                      }}
                      onKeyDown={destKeys.onKeyDown}
                      onBlur={() => setTimeout(() => setShowDestSuggestions(false), 150)}
                      required
                      data-testid="input-destination"
                    />
                    <PlaceSearchDropdown
                      suggestions={destSuggestions}
                      isLoading={destLoading}
                      visible={showDestSuggestions}
                      activeIndex={destKeys.activeIndex}
                      onSelect={selectDestination}
                    />
                  </div>
                  <button
                    type="button"
                    className="link text-left"
                    onClick={() =>
                      setCities([
                        newRow({ name: tripForm.destination.trim(), days: tripForm.days || "2" }),
                        newRow({ days: "2" }),
                      ])
                    }
                    data-testid="button-more-cities"
                  >
                    Going to more than one city?
                  </button>
                </Field>
              )}
              <Field
                id="plan-origin"
                label="Starting from"
                hint={
                  origin
                    ? !typed.origin && "Suggested, from your profile."
                    : "Optional. Without it, we leave out the cost of getting there."
                }
              >
                <div className="relative">
                  <Input
                    id="plan-origin"
                    type="text"
                    autoComplete="off"
                    placeholder="City or airport"
                    value={origin}
                    onChange={(e) => {
                      typeIn("origin", e.target.value);
                      setShowOriginSuggestions(e.target.value.trim().length >= 3);
                    }}
                    onKeyDown={originKeys.onKeyDown}
                    onBlur={() => setTimeout(() => setShowOriginSuggestions(false), 150)}
                    data-testid="input-origin"
                  />
                  <PlaceSearchDropdown
                    suggestions={originSuggestions}
                    isLoading={originLoading}
                    visible={showOriginSuggestions}
                    activeIndex={originKeys.activeIndex}
                    onSelect={selectOrigin}
                  />
                </div>
              </Field>
              {!several && (
                <Field id="plan-duration" label="How many days?">
                  <Input
                    id="plan-duration"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max="365"
                    placeholder="5"
                    value={tripForm.days}
                    onChange={(e) => setTripForm((prev) => ({ ...prev, days: e.target.value }))}
                    required
                    data-testid="input-duration"
                  />
                </Field>
              )}
              <Field
                id="plan-start-date"
                label="Start date (optional)"
                hint={
                  tripForm.startDate &&
                  dayCount > 0 &&
                  `Ends ${new Date(
                    computeEndDate(tripForm.startDate, dayCount)!,
                  ).toLocaleDateString("en-IN", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                  })}`
                }
              >
                <Input
                  id="plan-start-date"
                  type="date"
                  value={tripForm.startDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setTripForm((prev) => ({ ...prev, startDate: e.target.value }))}
                  data-testid="input-start-date"
                />
              </Field>
              <Field
                id="plan-group-size"
                label="How many of you?"
                hint={!typed.groupSize && "Suggested. Change it if you're not going alone."}
              >
                <Input
                  id="plan-group-size"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max={MAX_PEOPLE}
                  value={groupSize}
                  onChange={(e) => typeIn("groupSize", e.target.value)}
                  onBlur={() => suggestIfBlank("groupSize")}
                  data-testid="input-group-size"
                />
              </Field>
              <div className="col-span-full">
                <Field
                  id="plan-budget"
                  label="Budget for the whole trip (optional)"
                  hint={
                    typed.budget
                      ? undefined
                      : suggested
                        ? "Our estimate for a mid-range trip. Change it to what you want to spend."
                        : settledKey === tripKey && costInputs === null
                          ? `There's no cost estimate for ${several ? "all of these cities" : trip.destination} yet. We only have prices for trips within India.`
                          : pricesFailed
                            ? "We couldn't look up prices just now, so we can't suggest one."
                            : "Leave it blank and we'll suggest one."
                  }
                >
                  <div className="flex gap-3">
                    <CurrencySelect
                      value={tripForm.currency}
                      onChange={(currency) => {
                        currencyTouchedRef.current = true;
                        setTripForm((prev) => ({ ...prev, currency }));
                      }}
                    />
                    <Input
                      id="plan-budget"
                      type="number"
                      inputMode="numeric"
                      placeholder="Amount"
                      value={budget}
                      onChange={(e) => typeIn("budget", e.target.value)}
                      onBlur={() => suggestIfBlank("budget")}
                      min="0"
                      data-testid="input-budget"
                    />
                  </div>
                </Field>
              </div>
            </div>

            <fieldset id="plan-style">
              <legend className="mb-1.5 font-semibold">Trip style. Pick any that fit.</legend>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  className="pick col-span-full"
                  onClick={() => setSelectedStyles([])}
                  aria-pressed={selectedStyles.length === 0}
                  data-testid="travel-style-mixed"
                >
                  <strong>Mixed</strong>
                  <span>{selectedStyles.length ? "A bit of everything" : "Suggested"}</span>
                </button>
                {TRIP_STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    className="pick"
                    onClick={() => toggleStyle(style.id)}
                    aria-pressed={selectedStyles.includes(style.id)}
                    data-testid={`travel-style-${style.id}`}
                  >
                    <strong>{style.name}</strong>
                    <span>{style.caption}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <Field id="plan-notes" label="Anything else? (optional)">
              <Textarea
                id="plan-notes"
                placeholder="Must-sees, food you avoid, someone who can't walk far"
                value={tripForm.notes}
                onChange={(e) => setTripForm((prev) => ({ ...prev, notes: e.target.value }))}
                rows={3}
                data-testid="textarea-notes"
              />
            </Field>

            <Button type="submit" size="lg" data-testid="button-create-trip">
              {draft ? "Draft it again" : "Draft my plan"}
            </Button>
            {draft && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setTooLow(null);
                  setEditing(false);
                }}
                data-testid="button-back-to-draft"
              >
                Back to my draft
              </Button>
            )}
          </form>
        )}

        {planMode === "ai" && showDraft && (
          <div aria-live="polite" role="region" aria-label="Trip plan" className="pt-6">
            <CostSummary plan={plan} ask={draft!.ask} />
            {plan.undrafted?.length > 0 && (
              <p role="alert" className="mt-3 font-semibold" data-testid="undrafted">
                We couldn't draft {plan.undrafted.join(" or ")}, so those days are empty. Save the
                trip and add your own stops, or try another draft.
              </p>
            )}
            {plan.fewPlaces && (
              <p className="mt-3" data-testid="few-places">
                We only found so many real places in{" "}
                {routeLine(draft!.ask) || draft!.ask.destination}, so some days have fewer stops.
                You can add your own after you save.
              </p>
            )}

            {Array.isArray(plan.itinerary) &&
              plan.itinerary.map((d: any) => (
                <section key={`day-${d.day}`} className="plan-day">
                  <header>
                    <DayName
                      n={Number(d.day)}
                      day={d}
                      city={cityLine(draft!.ask, Number(d.day) - 1)}
                    />
                  </header>
                  <ol>
                    {sortByTime(Array.isArray(d.activities) ? d.activities : []).map(
                      (a: any, i: number) => (
                        <li key={i} className="spot">
                          <SpotTime time={a.time ? String(a.time) : undefined} />
                          <div className="min-w-0">
                            <h3>{String(a.placeName || a.title || "Stop")}</h3>
                            {a.address && (
                              <p className="spot-place">
                                <a
                                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.address)}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="underline underline-offset-4"
                                >
                                  {String(a.address)}
                                </a>
                              </p>
                            )}
                            {Number(a.entryFee) > 0 && (
                              <p className="spot-facts">Entry {fx.both(Number(a.entryFee))} each</p>
                            )}
                            {isFood(a) && (
                              <p className="spot-facts">
                                {Number(a.cost) > 0
                                  ? `About ${fx.both(Number(a.cost))} each`
                                  : "Price not known"}
                              </p>
                            )}
                            {a.localFoodRecommendations?.length > 0 && (
                              <p className="spot-facts">
                                Try {a.localFoodRecommendations.map(String).join(", ")}
                              </p>
                            )}
                          </div>
                        </li>
                      ),
                    )}
                  </ol>
                  {!d.activities?.length && (
                    <Empty trail title="Nothing for this day yet">
                      Save the trip and add your own stops, or try another draft.
                    </Empty>
                  )}
                </section>
              ))}

            <div
              className="mt-8 grid gap-3 border-t-4 border-foreground pt-6 sm:flex sm:flex-wrap"
              data-testid="draft-actions"
            >
              <Button
                size="lg"
                onClick={savePlan}
                disabled={createTripMutation.isPending || drafting}
                data-testid="button-save-trip"
              >
                {createTripMutation.isPending ? "Saving your trip" : "Save trip"}
              </Button>
              <Button
                size="lg"
                variant="outline"
                onClick={() => planTripMutation.mutate({ ask: draft!.ask, again: true })}
                disabled={createTripMutation.isPending || drafting}
                data-testid="button-another-draft"
              >
                {draftingAgain ? "Drafting another" : "Try another draft"}
              </Button>
              <Button
                size="lg"
                variant="ghost"
                onClick={() => setEditing(true)}
                disabled={drafting}
                data-testid="button-change-details"
              >
                Change details
              </Button>
              {draftingAgain && (
                <>
                  <Button
                    size="lg"
                    variant="ghost"
                    onClick={() => cancelDraft.current()}
                    data-testid="button-cancel-draft"
                  >
                    Cancel
                  </Button>
                  <p role="status" className="basis-full text-muted-foreground">
                    {slow ? "Still working." : "This can take a minute."} This draft stays until the
                    new one is ready.
                  </p>
                </>
              )}
            </div>

            {(plan.travelLogistics?.toDestination || plan.travelLogistics?.gettingAround) && (
              <section className="mt-8">
                <h2>Getting there and around</h2>
                {plan.travelLogistics.toDestination && (
                  <p className="mt-2">{plan.travelLogistics.toDestination}</p>
                )}
                {plan.travelLogistics.gettingAround && (
                  <p className="mt-2">{plan.travelLogistics.gettingAround}</p>
                )}
              </section>
            )}

            {(plan.accommodationSuggestions?.length > 0 || !!cost?.nights) && (
              <section className="mt-8">
                <h2>Where to stay</h2>
                {!!cost?.nights && !draft!.ask.places && (
                  <p className="mt-2">
                    Look for a room at up to {formatMoney(cost.perRoomNight, plan.currency)} a
                    night.
                  </p>
                )}
                <ul className="rows mt-2">
                  {(plan.accommodationSuggestions || []).map((stay: any, i: number) => (
                    <li key={i} className="py-3">
                      <h3>{stay.name}</h3>
                      <p className="text-muted-foreground">
                        {[
                          stay.area,
                          stay.priceRange && `about ${priceRange(stay.priceRange, fx)} a night`,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                      {stay.note && <p className="text-muted-foreground">{stay.note}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {Array.isArray(plan.packingList) && (
              <section className="mt-8">
                <div className="side-head">
                  <h2>What to pack</h2>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedPackingItems(plan.packingList)}
                      data-testid="button-select-all-packing"
                    >
                      Pick all
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSelectedPackingItems([])}
                      data-testid="button-deselect-all-packing"
                    >
                      Clear
                    </Button>
                  </div>
                </div>
                <ul className="mt-2 grid sm:grid-cols-2">
                  {plan.packingList.map((p: any, i: number) => {
                    const item = String(p);
                    return (
                      <li key={i}>
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
                          <Checkbox
                            checked={selectedPackingItems.includes(item)}
                            onCheckedChange={(on) =>
                              setSelectedPackingItems((prev) =>
                                on ? [...prev, item] : prev.filter((x) => x !== item),
                              )
                            }
                            data-testid={`checkbox-pack-${i}`}
                          />
                          {item}
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-1 text-muted-foreground">
                  {selectedPackingItems.length} of {plan.packingList.length} picked. They go on the
                  trip's packing list when you save.
                </p>
              </section>
            )}

            {Array.isArray(plan.safetyTips) && plan.safetyTips.length > 0 && (
              <section className="mt-8">
                <h2>Stay safe</h2>
                <ul className="rows mt-2">
                  {plan.safetyTips.map((s: any, i: number) => (
                    <li key={i} className="py-3">
                      {String(s)}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="mt-8 flex flex-wrap gap-3">
              <Button variant="outline" onClick={() => window.print()}>
                Print or save as PDF
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  const shareData = {
                    title: "Trip Plan",
                    text: `Plan for ${plan.destination}`,
                    url: window.location.href,
                  };
                  if (navigator.share) navigator.share(shareData).catch(() => {});
                  else navigator.clipboard?.writeText(shareData.url);
                }}
              >
                Share
              </Button>
            </div>

            {import.meta.env.DEV && (
              <details className="mt-6">
                <summary>Raw model output (dev only)</summary>
                <pre className="small mt-2 whitespace-pre-wrap">
                  {JSON.stringify(plan, null, 2)}
                </pre>
              </details>
            )}
          </div>
        )}
      </div>
    </Room>
  );
}

type Option = [value: string, label: string];

const GROUP_SIZES: Option[] = [
  ["1", "Just me"],
  ["2", "Two of us"],
  ["4", "3 to 5 people"],
  ["8", "6 or more"],
];

/** The budget can't cover the trip: say what would, and let them pick. */
function TooLow({
  check,
  ask,
  onDays,
  onBudget,
  onAnyway,
}: {
  check: BudgetCheck;
  ask: Ask;
  onDays: (days: number) => void;
  onBudget: (amount: number) => void;
  onAnyway: () => void;
}) {
  const money = (n: number) => formatMoney(n, ask.currency);
  const enough = roundBudget(check.lowestTotal);
  const { cheapestFound } = ratesFor(ask.destination);
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const where = routeLine(ask) || ask.destination;
  return (
    <div
      role="alert"
      className="mt-6 scroll-mt-24 border-y-4 border-foreground py-4"
      data-testid="budget-too-low"
    >
      <h2>
        {money(check.budget)} probably won't cover {days(ask.days)} in {where}
      </h2>
      <p className="mt-2">
        {cheapestFound ? "Our lowest estimate" : "Our lowest estimate, only approximate here,"}
        {ask.people > 1 ? ` for ${ask.people} people` : ""} is{" "}
        <strong>
          {cheapestFound ? "" : "about "}
          {money(check.lowestTotal)}
        </strong>
        , with {cheapestFound ? "the cheapest room we found" : "a typical budget room"}, simple food
        and a 10% buffer.
      </p>
      <PricesChecked ask={ask} />
      <div className="mt-4 grid gap-3 sm:flex sm:flex-wrap">
        {check.maxDays > 0 && (
          <Button onClick={() => onDays(check.maxDays)} data-testid="button-fewer-days">
            Make it {days(check.maxDays)}
          </Button>
        )}
        <Button
          variant={check.maxDays > 0 ? "outline" : "default"}
          onClick={() => onBudget(enough)}
          data-testid="button-raise-budget"
        >
          Raise the budget to {money(enough)}
        </Button>
        <Button variant="ghost" onClick={onAnyway} data-testid="button-draft-anyway">
          Draft anyway
        </Button>
      </div>
      <p className="mt-3 text-muted-foreground">
        "Draft anyway" keeps your {money(check.budget)} and will likely go over it.
      </p>
    </div>
  );
}

/** Which prices an estimate uses, and when they were checked. */
function PricesChecked({ ask }: { ask: Ask }) {
  return (ask.places ?? [{ id: "one", name: ask.destination }]).map((p) => (
    <PricesIn key={p.id} destination={short(p.name)} />
  ));
}

function PricesIn({ destination }: { destination: string }) {
  const r = ratesFor(destination);
  const on = (date: string) =>
    new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  return (
    <p className="mt-3 text-muted-foreground" data-testid="prices-checked">
      {r.listed
        ? `Room prices in ${destination} checked on ${on(r.checked)}. ${
            r.foodListed ? "Food and local transport" : "Typical Indian food and transport"
          } prices from ${on(r.foodChecked)}.`
        : `We haven't checked prices in ${destination} yet, so this uses typical prices for Indian cities: rooms from ${on(r.checked)}, food and transport from ${on(r.foodChecked)}.`}
    </p>
  );
}

function CostSummary({ plan, ask }: { plan: any; ask: Ask }) {
  const cost: PlanCost | undefined = plan.cost;
  const parts = plan.costBreakdown;
  const money = (n: number) => formatMoney(n, plan.currency);
  const people = `${ask.people} ${ask.people > 1 ? "people" : "person"}`;
  const who = `${people}, ${ask.days} ${ask.days === 1 ? "day" : "days"}`;

  if (!cost || !parts) {
    // Null means we have no prices there; anything else, that we couldn't look them up.
    const noPrices = (ask.places ?? [{ name: ask.destination, days: ask.days }]).some(
      (p, i) =>
        queryClient.getQueryData(
          costInputsQuery({
            ...ask,
            destination: p.name,
            days: p.days,
            origin: i ? "" : ask.origin,
          }).queryKey,
        ) === null,
    );
    const where = ask.places ? "all of these cities" : ask.destination;
    return (
      <div data-testid="cost-summary">
        <dl className="facts">
          <div>
            <dt>For</dt>
            <dd>{who}</dd>
          </div>
        </dl>
        <p className="mt-2">
          {noPrices
            ? `There's no cost estimate for ${where} yet. We only have prices for trips within India.`
            : `We couldn't look up prices for ${where} just now, so there's no cost estimate here.`}
        </p>
      </div>
    );
  }

  // The budget counts these on their own, so they aren't in the plan's total.
  const fares = cost.fares ?? 0;
  const unknown = missingFares({ ...ask, itinerary: plan.itinerary }).length;
  const rows: [string, React.ReactNode][] = [
    [
      "Estimated cost",
      `${money(parts.total + fares)} of ${cost.budgetSuggested ? "the suggested" : "your"} ${money(cost.budget)}`,
    ],
    ["For", who],
  ];
  if (cost.nights > 0) {
    rows.push([
      "Stay",
      `${money(parts.accommodation)} (${cost.nights} ${cost.nights === 1 ? "night" : "nights"}, ${cost.rooms} ${cost.rooms === 1 ? "room" : "rooms"})`,
    ]);
  }
  rows.push(["Food", money(parts.food)], ["Local transport", money(parts.transport)]);
  if (cost.gettingThereBy) {
    rows.push([
      "Getting there",
      `${money(parts.gettingThere)} by ${cost.gettingThereBy}, there and back`,
    ]);
  } else if (cost.gettingThereBy === null) {
    rows.push([
      "Getting there",
      ask.origin
        ? `Not included: we couldn't price the way from ${ask.origin}`
        : "Not included: you didn't say where you're starting",
    ]);
  }
  if (ask.places) {
    const some = unknown > 0 && "some fares aren't included";
    rows.push([
      "Between cities",
      fares
        ? [money(fares), some].filter(Boolean).join(", ")
        : unknown
          ? "Fares not included"
          : "Free",
    ]);
  }
  if (parts.activities > 0) rows.push(["Entry fees", money(parts.activities)]);
  rows.push(["10% buffer", money(parts.misc)]);

  return (
    <div data-testid="cost-summary">
      {!cost.fits && (
        <p role="alert" className="mb-4 border-y-4 border-foreground py-3 font-semibold">
          Likely over budget: we estimate {money(parts.total + fares - cost.budget)} more than{" "}
          {cost.budgetSuggested ? "the suggested" : "your"} {money(cost.budget)}, even with the
          cheapest choices. Plan fewer days or raise the budget.
        </p>
      )}
      <dl className="facts">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {cost.swaps.length > 0 && (
        <p className="mt-3">To keep the cost down: {cost.swaps.join(", ")}.</p>
      )}
      <PricesChecked ask={ask} />
    </div>
  );
}

interface GroupSizeSelectProps {
  id: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  invalid?: boolean;
  testId?: string;
}

function GroupSizeSelect({ id, value, options, onChange, invalid, testId }: GroupSizeSelectProps) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-invalid={invalid} data-testid={testId}>
        <SelectValue placeholder="Choose" />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map(([v, label]) => (
          <SelectItem key={v} value={v}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function CurrencySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Currency" className="w-28 shrink-0">
        <SelectValue placeholder="INR" />
      </SelectTrigger>
      <SelectContent position="popper">
        {Object.entries(CURRENCY_FORMAT).map(([code, { symbol }]) => (
          <SelectItem key={code} value={code}>
            {symbol} {code}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
