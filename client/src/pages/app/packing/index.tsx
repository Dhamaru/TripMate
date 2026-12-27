import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Reorder } from "framer-motion";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Empty, Failed, Field, PageHead, Still } from "@/components/page/PageParts";
import { ToolAbout } from "@/components/page/ToolAbout";
import { ToastAction } from "@/components/ui/toast";
import { Suitcase, hop } from "./Suitcase";
import { SortablePackingItem } from "@/components/SortablePackingItem";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { usePresence } from "@/hooks/usePresence";
import { useSocket } from "@/hooks/useSocket";
import { apiRequest, throwIfResNotOk } from "@/lib/queryClient";
import type { IPackingListItem, PackingList, Trip } from "@shared/schema";
import "./packing.css";

type PackingItem = IPackingListItem & { is_mandatory?: boolean; category?: string };

// Every model's toJSON (shared/schema.ts baseToJSON) rewrites _id -> id, so
// API responses never actually carry `_id` — only the raw Mongoose document
// does, before serialization. Reading `._id` directly on anything that came
// back from a fetch always silently returns undefined. Use this everywhere
// an id is read off an API response (trips, packing lists, templates).
function getId(obj: any): string {
  return String(obj?._id || obj?.id || "");
}

const SEASONS = ["Summer", "Winter", "Spring", "Autumn"] as const;
type Season = (typeof SEASONS)[number];

// Mandatory documents (passport, IDs, insurance) don't change with the
// season — whether you've got your passport ready has nothing to do with
// whether it's Summer or Winter. Stored in one dedicated season-independent
// list (season: "Documents", never a per-trip list) instead of being
// duplicated inside every season's own list, which used to mean checking
// off "Passport" in Summer didn't carry over to Winter at all.
const DOCUMENTS_SEASON = "Documents";

// The name saved with existing lists; shown as "Documents".
const ID_CATEGORY = "Government / ID Documents";

const MANDATORY_ITEMS = [
  { name: "Aadhaar Card", is_mandatory: true },
  { name: "Passport", is_mandatory: true },
  { name: "Driving Licence", is_mandatory: true },
  { name: "Voter ID", is_mandatory: true },
  { name: "PAN Card", is_mandatory: true },
  { name: "Travel Insurance (Policy + Number)", is_mandatory: true },
  { name: "COVID / Vaccination Certificate", is_mandatory: true },
  { name: "Country-specific Visas", is_mandatory: true },
];

const SEASONAL_DEFAULTS: Record<Season, { name: string; category: string }[]> = {
  Summer: [
    { name: "Sunscreen", category: "Toiletries" },
    { name: "Sunglasses", category: "Accessories" },
    { name: "Hat / Cap", category: "Accessories" },
    { name: "Swimwear", category: "Clothing" },
    { name: "Light Cotton Clothes", category: "Clothing" },
    { name: "Sandals / Flip-flops", category: "Footwear" },
    { name: "Water Bottle", category: "Misc" },
    { name: "Insect Repellent", category: "Toiletries" },
  ],
  Winter: [
    { name: "Thermal Wear", category: "Clothing" },
    { name: "Heavy Jacket / Coat", category: "Clothing" },
    { name: "Gloves & Scarf", category: "Accessories" },
    { name: "Woolen Socks", category: "Clothing" },
    { name: "Moisturizer / Lip Balm", category: "Toiletries" },
    { name: "Boots", category: "Footwear" },
    { name: "Hand Warmers", category: "Misc" },
  ],
  Spring: [
    { name: "Light Jacket", category: "Clothing" },
    { name: "Umbrella / Raincoat", category: "Misc" },
    { name: "Comfortable Walking Shoes", category: "Footwear" },
    { name: "Allergy Medicine", category: "Meds" },
    { name: "Layered Clothing", category: "Clothing" },
  ],
  Autumn: [
    { name: "Light Sweater / Cardigan", category: "Clothing" },
    { name: "Windbreaker", category: "Clothing" },
    { name: "Boots / Closed Shoes", category: "Footwear" },
    { name: "Lip Balm", category: "Toiletries" },
    { name: "Scarf", category: "Accessories" },
  ],
};

class ListConflictError extends Error {}

export default function PackingChecklist() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeSeason, setActiveSeason] = useState<Season>("Summer");
  const [newItemName, setNewItemName] = useState("");

  // New Features State
  const [searchTerm, setSearchTerm] = useState("");
  const [filterBy, setFilterBy] = useState<"all" | "packed" | "unpacked">("all");
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const [selectedTripId, setSelectedTripId] = useState<string>("none");
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateToLoad, setTemplateToLoad] = useState<any>(null);

  const {
    data: userTrips,
    isError: tripsFailed,
    refetch: loadTrips,
  } = useQuery<Trip[]>({
    queryKey: ["/api/v1/trips?light=true"],
  });

  // Deep-linked from a trip's own page (?tripId=...) — pre-select it
  // instead of leaving the user to hunt for it in the dropdown.
  useEffect(() => {
    const tripId = new URLSearchParams(window.location.search).get("tripId");
    if (tripId && userTrips?.some((t) => getId(t) === tripId)) {
      setSelectedTripId(tripId);
    }
  }, [userTrips]);

  const {
    data: templates,
    isError: templatesFailed,
    refetch: loadTemplates,
  } = useQuery<any[]>({
    queryKey: ["/api/v1/packing-lists/templates"],
  });

  const {
    data: packingLists,
    isError: listsFailed,
    refetch: loadLists,
  } = useQuery<PackingList[]>({
    queryKey: ["/api/v1/packing-lists"],
  });

  // Until the lists arrive we don't know what's packed. A failed request used to
  // count as "no lists yet": the starter list showed as if it were theirs, and
  // saving it made a second one.
  const isLoading = !packingLists;

  // Atlas can add/toggle/remove packing items via chat from any page — this
  // page previously had no way to hear about that live (the only
  // trip-mutation listener in the app lives in TripDetail.tsx, which isn't
  // mounted here), so a change made through Atlas while sitting on this
  // page directly required a manual reload to actually see it, same bug
  // class as the itinerary one fixed alongside this. usePresence joins the
  // socket room for the currently-selected trip (a no-op when no trip is
  // selected, i.e. "none" — the hook itself skips on a falsy tripId).
  usePresence(selectedTripId !== "none" ? selectedTripId : "");
  const socketRef = useSocket();
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || selectedTripId === "none") return;
    const onMutation = (mutation: { type: string }) => {
      if (mutation.type === "packing-updated" || mutation.type === "packing-deleted") {
        queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
      }
    };
    socket.on("trip-mutation", onMutation);
    return () => {
      socket.off("trip-mutation", onMutation);
    };
  }, [socketRef, selectedTripId, queryClient]);

  const currentList = packingLists?.find((list) => {
    if (selectedTripId !== "none") {
      return String(list.tripId) === selectedTripId;
    }
    // For general list (no trip selected), exclude lists that belong to a trip
    return (list.season === activeSeason || list.name.includes(activeSeason)) && !list.tripId;
  });

  // One global, season/trip-independent Documents list — see
  // DOCUMENTS_SEASON above for why.
  const documentsList = packingLists?.find(
    (list) => list.season === DOCUMENTS_SEASON && !list.tripId,
  );

  const [localDocItems, setLocalDocItems] = useState<PackingItem[]>([]);
  const [isDirtyDocs, setIsDirtyDocs] = useState(false);
  // updatedAt of each list when its draft was last synced from the server.
  const loadedVersionRef = useRef<Record<string, string | Date | undefined>>({});
  const [localGearItems, setLocalGearItems] = useState<PackingItem[]>([]);
  const [isDirtyGear, setIsDirtyGear] = useState(false);

  // Save is deliberately manual (see handleSave below) — but a silent
  // reload/tab-close was the actual live-reported bug: check off items,
  // refresh, they're gone with zero warning. This doesn't change the
  // manual-save design, it just stops the loss from being silent.
  useEffect(() => {
    if (!isDirtyGear && !isDirtyDocs) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirtyGear, isDirtyDocs]);

  // "Which season/trip am I looking at" — switching this must always show
  // that context's own gear list, never leave the previous context's
  // (possibly unsaved) items on screen. A draft cache keyed by this means
  // switching away and back restores exactly what was there, saved or
  // not — no data is ever silently lost by tab-switching mid-edit.
  const contextKey =
    selectedTripId !== "none" ? `trip:${selectedTripId}` : `season:${activeSeason}`;
  const contextRef = useRef(contextKey);
  contextRef.current = contextKey;
  const gearDraftsRef = useRef<Record<string, { items: PackingItem[]; dirty: boolean }>>({});
  const prevContextKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const prevKey = prevContextKeyRef.current;
    if (prevKey === contextKey) return;
    if (prevKey !== null) {
      gearDraftsRef.current[prevKey] = { items: localGearItems, dirty: isDirtyGear };
    }
    const cached = gearDraftsRef.current[contextKey];
    if (cached) {
      setLocalGearItems(cached.items);
      setIsDirtyGear(cached.dirty);
    } else if (currentList) {
      setLocalGearItems(currentList.items.filter((i: any) => !i.is_mandatory));
      setIsDirtyGear(false);
    } else if (!isLoading) {
      setLocalGearItems(
        SEASONAL_DEFAULTS[activeSeason].map((i) => ({
          ...i,
          quantity: 1,
          packed: false,
        })) as PackingItem[],
      );
      setIsDirtyGear(false);
    }
    prevContextKeyRef.current = contextKey;
    // Only re-run on an actual context switch — currentList/isLoading
    // changes for the *same* context are handled by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey]);

  // Sync gear with server state for the CURRENT context (initial load, or
  // a refetch after this exact list was saved). Must NOT run while there
  // are unsaved edits (isDirtyGear) — currentList comes from React Query
  // and gets a new object identity on every background refetch (window
  // refocus, socket-triggered invalidation, etc.), and this used to
  // unconditionally overwrite localGearItems and reset the dirty flag
  // whenever that happened, silently discarding pending checkbox toggles
  // the user hadn't saved yet.
  useEffect(() => {
    if (isDirtyGear) return;
    if (currentList) {
      loadedVersionRef.current[getId(currentList)] = (currentList as any).updatedAt;
      setLocalGearItems(currentList.items.filter((i: any) => !i.is_mandatory));
    } else if (!isLoading) {
      setLocalGearItems(
        SEASONAL_DEFAULTS[activeSeason].map((i) => ({
          ...i,
          quantity: 1,
          packed: false,
        })) as PackingItem[],
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentList, isLoading, isDirtyGear]);

  // Documents never depend on season or trip — one list, always in sync
  // regardless of which tab is active.
  useEffect(() => {
    if (isDirtyDocs) return;
    if (documentsList) {
      loadedVersionRef.current[getId(documentsList)] = (documentsList as any).updatedAt;
      setLocalDocItems(documentsList.items);
    } else if (!isLoading) {
      // First time this account gets a Documents list: carry forward
      // packed state from any pre-existing per-season list that
      // already had these items embedded (the old, pre-split data
      // shape), rather than resetting every user's already-checked
      // documents back to unpacked.
      const priorMandatory = (packingLists || []).flatMap((l: any) =>
        (l.items || []).filter((i: any) => i.is_mandatory),
      );
      setLocalDocItems(
        MANDATORY_ITEMS.map((i) => {
          const prior = priorMandatory.find((m: any) => m.name === i.name && m.packed);
          return {
            ...i,
            quantity: 1,
            packed: !!prior,
            category: ID_CATEGORY,
            is_mandatory: true,
          };
        }) as PackingItem[],
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentsList, isLoading, isDirtyDocs]);

  // Saving is manual-only — the Save button is the single source of
  // truth for when a write happens. No debounced autosave and no
  // save-on-unload/navigate-away: isDirtyDocs/isDirtyGear only drive the
  // button's visual state, never trigger a network request on their own.

  // Merged view for rendering/search/filter/reorder — documents first,
  // then this season's gear. Every mutation (toggle/quantity/delete/
  // reorder/paste/template-load) operates on this combined array and
  // passes the result to updateLocalItems, which resplits it back into
  // the two underlying buckets by is_mandatory.
  const items = [...localDocItems, ...localGearItems];
  // Two ticks can land before the page has redrawn once: each builds on the last.
  const latest = useRef(items);
  latest.current = items;

  const updateLocalItems = (newItems: PackingItem[]) => {
    latest.current = newItems;
    const docs = newItems.filter((i) => i.is_mandatory);
    const gear = newItems.filter((i) => !i.is_mandatory);
    setLocalDocItems(docs);
    setIsDirtyDocs(true);
    setLocalGearItems(gear);
    setIsDirtyGear(true);
  };

  const createListMutation = useMutation({
    mutationFn: async (newItems: IPackingListItem[]) => {
      const tripId = selectedTripId !== "none" ? selectedTripId : undefined;
      const tripName = tripId
        ? userTrips?.find((t) => getId(t) === tripId)?.destination || "Trip"
        : activeSeason;

      const res = await apiRequest("POST", "/api/v1/packing-lists", {
        name: `${tripName} Packing List`,
        season: activeSeason,
        tripId: tripId,
        items: newItems,
      });
      // apiRequest never throws on non-2xx — without this, a rejected
      // save (expired session, permission error) still resolved as
      // "success", showed a "List Saved" toast, and the optimistic
      // update was then silently overwritten by the real server state
      // on the next invalidateQueries refetch — the checkbox appeared
      // to revert with no visible error.
      await throwIfResNotOk(res);
      return res.json();
    },
    onMutate: async (newItems) => {
      await queryClient.cancelQueries({ queryKey: ["/api/v1/packing-lists"] });
      const previousLists = queryClient.getQueryData<PackingList[]>(["/api/v1/packing-lists"]);
      const tripId = selectedTripId !== "none" ? selectedTripId : undefined;
      const tripName = tripId
        ? userTrips?.find((t) => getId(t) === tripId)?.destination || "Trip"
        : activeSeason;

      const optimisticList: PackingList = {
        _id: "optimistic-" + Date.now(),
        name: `${tripName} Packing List`,
        season: activeSeason,
        tripId: tripId as any,
        items: newItems,
        userId: "current-user",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as PackingList;
      queryClient.setQueryData<PackingList[]>(["/api/v1/packing-lists"], (old) =>
        old ? [...old, optimisticList] : [optimisticList],
      );
      return { previousLists };
    },
    onSuccess: () => {
      setIsDirtyGear(false);
      toast({ title: "List saved" });
    },
    onError: (err, newItems, context) => {
      queryClient.setQueryData(["/api/v1/packing-lists"], context?.previousLists);
      toast({
        title: "List not saved",
        description: "Your ticks are still here. Try again.",
        variant: "destructive",
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
    },
  });

  // Whole-list save with the version this page loaded: if a collaborator
  // saved in between, the server answers 409 instead of erasing their change.
  const saveListItems = async (id: string, newItems: IPackingListItem[]) => {
    // The version the draft was started from (recorded when the page last
    // synced from the server), not whatever the cache holds now: a
    // collaborator's save refetches the cache, and saving against that
    // would overwrite their change without a conflict.
    const base = loadedVersionRef.current[id];
    const res = await apiRequest("PUT", `/api/v1/packing-lists/${id}`, {
      items: newItems,
      ...(base ? { baseUpdatedAt: new Date(base).toISOString() } : {}),
    });
    if (res.status === 409) {
      const body = await res.json().catch(() => ({}));
      throw new ListConflictError(
        body?.error || "Someone else just changed this list. Reload to see their changes.",
      );
    }
    await throwIfResNotOk(res);
    const saved = await res.json();
    // A quick second save builds on this one, not the version before it.
    if (saved?.updatedAt) loadedVersionRef.current[id] = saved.updatedAt;
    return saved;
  };

  const updateListMutation = useMutation({
    mutationFn: ({ id, newItems }: { id: string; newItems: IPackingListItem[] }) =>
      saveListItems(id, newItems),
    onMutate: async ({ id, newItems }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/v1/packing-lists"] });
      const previousLists = queryClient.getQueryData<PackingList[]>(["/api/v1/packing-lists"]);
      queryClient.setQueryData<PackingList[]>(
        ["/api/v1/packing-lists"],
        (old) =>
          old?.map((list) =>
            getId(list) === id ? ({ ...list, items: newItems } as PackingList) : list,
          ) || [],
      );
      return { previousLists };
    },
    onSuccess: () => {
      setIsDirtyGear(false);
      toast({
        title: "List saved",
      });
    },
    onError: (err, variables, context) => {
      queryClient.setQueryData(["/api/v1/packing-lists"], context?.previousLists);
      toast({
        title: err instanceof ListConflictError ? "List changed" : "List not saved",
        description:
          err instanceof ListConflictError ? err.message : "Your ticks are still here. Try again.",
        variant: "destructive",
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
    },
  });

  // Documents list is a single global list (no season/tripId), saved
  // independently of whichever season's gear list is currently active.
  const createDocsListMutation = useMutation({
    mutationFn: async (newItems: IPackingListItem[]) => {
      const res = await apiRequest("POST", "/api/v1/packing-lists", {
        name: "Travel Documents",
        season: DOCUMENTS_SEASON,
        items: newItems,
      });
      await throwIfResNotOk(res);
      return res.json();
    },
    onMutate: async (newItems) => {
      await queryClient.cancelQueries({ queryKey: ["/api/v1/packing-lists"] });
      const previousLists = queryClient.getQueryData<PackingList[]>(["/api/v1/packing-lists"]);
      const optimisticList: PackingList = {
        _id: "optimistic-docs-" + Date.now(),
        name: "Travel Documents",
        season: DOCUMENTS_SEASON,
        items: newItems,
        userId: "current-user",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as PackingList;
      queryClient.setQueryData<PackingList[]>(["/api/v1/packing-lists"], (old) =>
        old ? [...old, optimisticList] : [optimisticList],
      );
      return { previousLists };
    },
    onSuccess: () => {
      setIsDirtyDocs(false);
    },
    onError: (err, newItems, context) => {
      queryClient.setQueryData(["/api/v1/packing-lists"], context?.previousLists);
      toast({
        title: "Documents not saved",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
    },
  });

  const updateDocsListMutation = useMutation({
    mutationFn: ({ id, newItems }: { id: string; newItems: IPackingListItem[] }) =>
      saveListItems(id, newItems),
    onMutate: async ({ id, newItems }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/v1/packing-lists"] });
      const previousLists = queryClient.getQueryData<PackingList[]>(["/api/v1/packing-lists"]);
      queryClient.setQueryData<PackingList[]>(
        ["/api/v1/packing-lists"],
        (old) =>
          old?.map((list) =>
            getId(list) === id ? ({ ...list, items: newItems } as PackingList) : list,
          ) || [],
      );
      return { previousLists };
    },
    onSuccess: () => {
      setIsDirtyDocs(false);
    },
    onError: (err, variables, context) => {
      queryClient.setQueryData(["/api/v1/packing-lists"], context?.previousLists);
      toast({
        title: err instanceof ListConflictError ? "List changed" : "List not saved",
        description:
          err instanceof ListConflictError ? err.message : "Your ticks are still here. Try again.",
        variant: "destructive",
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
    },
  });

  const didNotWork = () =>
    void toast({
      title: "That didn't work",
      description: "Try again in a moment.",
      variant: "destructive",
    });

  const duplicateListMutation = useMutation({
    mutationFn: async (listId: string) => {
      const res = await apiRequest("POST", `/api/v1/packing-lists/${listId}/duplicate`);
      await throwIfResNotOk(res);
      return res.json();
    },
    onSuccess: (newList) => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
      toast({ title: "List copied", description: newList.name });
    },
    onError: didNotWork,
  });

  const handleCopyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(items, null, 2));
      toast({
        title: "Items copied",
        description: "Open another trip's list and paste them there.",
      });
    } catch (err) {
      toast({
        title: "Not copied",
        description: "Your browser blocked it.",
        variant: "destructive",
      });
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const importedItems = JSON.parse(text);
      if (!Array.isArray(importedItems)) throw new Error("Invalid format");

      // Merge items, avoiding exact duplicates by name
      const existingNames = new Set(items.map((i) => i.name.toLowerCase()));
      const newItems = [...items];
      let addedCount = 0;

      importedItems.forEach((item: any) => {
        if (item.name && !existingNames.has(item.name.toLowerCase())) {
          newItems.push({
            ...item,
            quantity: item.quantity || 1,
            packed: false, // Reset packed status on paste
          });
          existingNames.add(item.name.toLowerCase());
          addedCount++;
        }
      });

      if (addedCount > 0) {
        updateLocalItems(newItems);
        toast({ title: `${addedCount} ${addedCount === 1 ? "item" : "items"} added` });
      } else {
        toast({
          title: "Nothing new",
          description: "Everything you copied is already here.",
        });
      }
    } catch (err) {
      toast({
        title: "Nothing to paste",
        description: "Copy the items from another list first.",
        variant: "destructive",
      });
    }
  };

  const createTemplateMutation = useMutation({
    mutationFn: async (data: { name: string; items: IPackingListItem[] }) => {
      const res = await apiRequest("POST", `/api/v1/packing-lists/templates`, data);
      await throwIfResNotOk(res);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists/templates"] });
      setIsTemplateModalOpen(false);
      setTemplateName("");
      toast({
        title: "Template saved",
      });
    },
    onError: didNotWork,
  });

  const deleteTemplateMutation = useMutation({
    mutationFn: async (id: string) => {
      await throwIfResNotOk(await apiRequest("DELETE", `/api/v1/packing-lists/templates/${id}`));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists/templates"] });
      toast({ title: "Template deleted" });
    },
    onError: didNotWork,
  });

  // Documents and gear are two separate underlying lists — Save writes
  // whichever one(s) actually have unsaved changes.
  const handleSave = () => {
    if (isDirtyGear) {
      const currentId = currentList ? getId(currentList) : "";
      if (currentId && !currentId.startsWith("optimistic-")) {
        updateListMutation.mutate({ id: currentId, newItems: localGearItems });
      } else {
        createListMutation.mutate(localGearItems);
      }
    }
    if (isDirtyDocs) {
      const docsId = documentsList ? getId(documentsList) : "";
      if (docsId && !docsId.startsWith("optimistic-")) {
        updateDocsListMutation.mutate({ id: docsId, newItems: localDocItems });
      } else {
        createDocsListMutation.mutate(localDocItems);
      }
    }
  };

  const handleQuantityChange = (index: number, newQty: number) => {
    const newItems = [...items];
    newItems[index] = { ...newItems[index], quantity: newQty };
    updateLocalItems(newItems);
  };

  const suitcase = useRef<SVGSVGElement>(null);
  // Lists that have had their "All packed" already.
  const cheered = useRef(new Set<string>());
  const cheer = (now: PackingItem[]) => {
    if (!now.length || !now.every((i) => i.packed) || cheered.current.has(contextKey)) return;
    cheered.current.add(contextKey);
    toast({ title: "All packed", description: "Save the list and you're ready to go." });
  };

  const handleToggle = (index: number, row: Element | null) => {
    const newItems = latest.current.map((item, i) =>
      i === index ? { ...item, packed: !item.packed } : item,
    );
    if (newItems[index].packed) hop(row, suitcase.current, newItems[index].name);
    updateLocalItems(newItems);
    cheer(newItems);
  };

  const handleRename = (index: number, name: string) =>
    updateLocalItems(items.map((item, i) => (i === index ? { ...item, name } : item)));

  const toggleCategory = (cat: string) => {
    const newSet = new Set(collapsedCategories);
    if (newSet.has(cat)) newSet.delete(cat);
    else newSet.add(cat);
    setCollapsedCategories(newSet);
  };

  const handleDuplicate = () => {
    const currentId = currentList ? getId(currentList) : "";
    if (currentId && !currentId.startsWith("optimistic-")) duplicateListMutation.mutate(currentId);
  };

  const handleSaveTemplate = () => {
    if (!templateName) return;
    createTemplateMutation.mutate({
      name: templateName,
      items: items.map((i) => ({ ...i, packed: false })),
    });
  };

  const handleLoadTemplate = (template: any) => {
    const newItems = [
      ...items.filter((i) => i.is_mandatory),
      ...template.items.map((i: any) => ({ ...i, packed: false })),
    ];
    updateLocalItems(newItems);
    toast({ title: `${template.name} is now your list` });
  };

  const handlePrint = () => {
    setCollapsedCategories(new Set());
    setTimeout(() => window.print(), 100);
  };

  const handleSmartSuggest = async () => {
    let suggestedItems: PackingItem[] = [];

    // 1. Always include Mandatory & Seasonal Defaults
    const defaults = [
      ...MANDATORY_ITEMS.map((i) => ({
        ...i,
        quantity: 1,
        packed: false,
        category: ID_CATEGORY,
        is_mandatory: true,
      })),
      ...SEASONAL_DEFAULTS[activeSeason].map((i) => ({ ...i, quantity: 1, packed: false })),
    ];
    suggestedItems = [...defaults];

    // 2. If Trip Selected, fetch weather-based suggestions
    if (selectedTripId !== "none") {
      const trip = userTrips?.find((t) => getId(t) === selectedTripId);
      if (trip && trip.destination) {
        try {
          toast({
            title: `Checking the weather in ${trip.destination}`,
          });
          const res = await apiRequest(
            "GET",
            `/api/v1/weather?city=${encodeURIComponent(trip.destination)}`,
          );
          if (!res.ok) throw new Error(`weather ${res.status}`);
          const data = await res.json();

          const cond = String(data?.current?.condition || "").toLowerCase();
          const temp = Number(data?.current?.temperature ?? 22);

          const weatherAdditions: { name: string; category: string }[] = [];

          if (cond.includes("rain") || cond.includes("drizzle")) {
            weatherAdditions.push(
              { name: "Umbrella", category: "Weather Gear" },
              { name: "Raincoat / Poncho", category: "Weather Gear" },
              { name: "Waterproof Shoes", category: "Footwear" },
            );
          }
          if (temp < 15) {
            weatherAdditions.push(
              { name: "Heavy Jacket", category: "Clothing" },
              { name: "Gloves", category: "Accessories" },
              { name: "Warm Beanie", category: "Accessories" },
            );
          }
          if (temp > 28) {
            weatherAdditions.push(
              { name: "Sunscreen (High SPF)", category: "Toiletries" },
              { name: "Sun Hat", category: "Accessories" },
              { name: "Aloe Vera Gel", category: "Toiletries" },
            );
          }

          // Merchant/Transport specific?
          // For now just weather.

          weatherAdditions.forEach((add) => {
            suggestedItems.push({ ...add, quantity: 1, packed: false });
          });
        } catch (e) {
          console.error("Weather fetch failed", e);
          toast({
            title: "No forecast",
            description: "Used the usual list for the season instead.",
            variant: "destructive",
          });
        }
      }
    }

    // Merge with existing logic:
    // We don't want to duplicate items that already exist by name.
    const existingNames = new Set(items.map((i) => i.name.toLowerCase()));
    const newItems = [...items];
    let addedCount = 0;

    suggestedItems.forEach((s) => {
      if (!existingNames.has(s.name.toLowerCase())) {
        newItems.push(s as PackingItem);
        existingNames.add(s.name.toLowerCase());
        addedCount++;
      }
    });

    if (addedCount > 0) {
      updateLocalItems(newItems);
      toast({
        title: `${addedCount} ${addedCount === 1 ? "item" : "items"} added`,
      });
    } else {
      toast({
        title: "Nothing to add",
        description: "You already have everything we'd suggest.",
      });
    }
  };

  const handleDelete = (index: number) => {
    if (items[index].is_mandatory) {
      toast({
        title: "That one stays",
        description: "It's part of every documents list.",
      });
      return;
    }
    const gone = items[index];
    const from = contextKey;
    updateLocalItems(items.filter((_, i) => i !== index));
    toast({
      title: `${gone.name} deleted`,
      action: (
        <ToastAction
          altText={`Put ${gone.name} back`}
          data-testid="undo-delete-item"
          onClick={() => {
            const back = (list: PackingItem[]) => {
              const at = Math.max(0, index - localDocItems.length);
              return [...list.slice(0, at), gone, ...list.slice(at)];
            };
            // Another list may be open by now: it goes back where it came from.
            const draft = gearDraftsRef.current[from];
            if (contextRef.current === from) {
              setLocalGearItems(back);
              setIsDirtyGear(true);
            } else if (draft) {
              gearDraftsRef.current[from] = { items: back(draft.items), dirty: true };
            }
          }}
        >
          Undo
        </ToastAction>
      ),
    });
  };

  const handleAdd = () => {
    if (!newItemName.trim()) return;
    const newItem: IPackingListItem = {
      name: newItemName.trim(),
      quantity: 1,
      packed: false,
      category: "Misc",
    };
    updateLocalItems([...items, newItem]);
    setNewItemName("");
  };

  // Reorder.Group only sees one category's (filtered, visible) items at a
  // time, so we can't just replace `items` with what it hands back — that
  // would drop every item outside this category/filter. Instead walk the
  // full list in its existing order and, at each slot that belonged to
  // this visible subset (matched by object identity), substitute the next
  // item from the new order — leaving every other item exactly where it was.
  const handleReorderCategory = (category: string, newOrder: PackingItem[]) => {
    const inThisDrag = new Set(newOrder);
    let cursor = 0;
    const updated = items.map((item) => {
      let cat = item.category || "Misc";
      if (cat === "Documents") cat = ID_CATEGORY;
      if (cat === category && inThisDrag.has(item)) {
        return newOrder[cursor++];
      }
      return item;
    });
    updateLocalItems(updated);
  };

  // Filter Logic
  const filteredItems = items.filter((item) => {
    const matchSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchFilter =
      filterBy === "all" ? true : filterBy === "packed" ? item.packed : !item.packed;
    return matchSearch && matchFilter;
  });

  const itemsByCategory = filteredItems.reduce(
    (acc, item) => {
      // Rename 'Documents' category to 'Government / ID Documents' for display if needed
      let cat = item.category || "Misc";
      if (cat === "Documents") cat = ID_CATEGORY;

      if (!acc[cat]) acc[cat] = [];
      acc[cat].push(item);
      return acc;
    },
    {} as Record<string, PackingItem[]>,
  );

  const packedCount = items.filter((i) => i.packed).length;

  // Categories start collapsed — the user expands the ones they want to
  // work on. Only auto-collapses the first time a set of categories shows
  // up (didAutoCollapse guard) so it never fights a user who's since
  // opened something.
  const didAutoCollapse = useRef(false);
  useEffect(() => {
    const cats = Object.keys(itemsByCategory);
    if (!didAutoCollapse.current && cats.length > 0) {
      didAutoCollapse.current = true;
      setCollapsedCategories(new Set(cats));
    }
  }, [itemsByCategory]);

  /** Keyboard version of dragging: swap an item with its neighbour. */
  const moveItem = (category: string, shown: PackingItem[], item: PackingItem, by: number) => {
    const from = shown.indexOf(item);
    const to = from + by;
    if (to < 0 || to >= shown.length) return;
    const next = [...shown];
    [next[from], next[to]] = [next[to], next[from]];
    handleReorderCategory(category, next);
  };

  const dirty = isDirtyGear || isDirtyDocs;
  const saving = createListMutation.isPending || updateListMutation.isPending;
  const setAll = (packed: boolean) => {
    const now = items.map((i) => ({ ...i, packed }));
    updateLocalItems(now);
    cheer(now);
  };

  if (!packingLists) {
    return (
      <div className="page">
        <PageHead title="Packing" />
        {listsFailed ? (
          <Empty
            title="Your packing list didn't load"
            action={
              <Button onClick={() => loadLists()} data-testid="button-retry-packing">
                Try again
              </Button>
            }
          >
            What you've saved is safe. Check your connection and try again.
          </Empty>
        ) : (
          <Still label="Opening your list" />
        )}
      </div>
    );
  }

  return (
    <div className="packing">
      <div className="split">
        <div className="split-stay grid gap-6">
          <div>
            <PageHead title="Packing" />
            <ToolAbout tool="packing" />
          </div>
          <div>
            <div className="case-row">
              <Suitcase part={items.length ? packedCount / items.length : 0} at={suitcase} />
              <p className="packed-count" aria-live="polite" data-testid="packed-count">
                {packedCount} of {items.length} packed
              </p>
            </div>
            {!currentList && !documentsList && !dirty && (
              <p className="mt-2 text-muted-foreground">
                A list to start from. Tick or change anything, then save it.
              </p>
            )}
          </div>

          <div className="no-print grid gap-5">
            <Field id="packing-trip" label="Which trip?">
              <Select value={selectedTripId} onValueChange={setSelectedTripId}>
                <SelectTrigger id="packing-trip">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Any trip</SelectItem>
                  {userTrips?.map((trip) => (
                    <SelectItem key={getId(trip)} value={getId(trip)}>
                      {trip.destination}
                      {trip.startDate &&
                        `, ${new Date(trip.startDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {tripsFailed && !userTrips && <Failed what="Your trips" onRetry={loadTrips} />}
            <div className="seasons" role="group" aria-label="Season">
              {SEASONS.map((season) => (
                <button
                  key={season}
                  type="button"
                  className="btn"
                  aria-pressed={activeSeason === season}
                  onClick={() => setActiveSeason(season)}
                >
                  {season}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button variant="outline" onClick={handleSmartSuggest}>
                Suggest items
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">More</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onSelect={() => setIsTemplateModalOpen(true)}>
                    Templates
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={handleDuplicate}>
                    Duplicate this list
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={handleCopyToClipboard}>Copy items</DropdownMenuItem>
                  <DropdownMenuItem onSelect={handlePasteFromClipboard}>
                    Paste items
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={handlePrint}>Print</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAll(true)}>Tick everything</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAll(false)}>
                    Untick everything
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        <div>
          <form
            className="no-print grid grid-cols-[minmax(0,1fr)_auto] gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              handleAdd();
            }}
          >
            <Input
              aria-label="Add an item"
              placeholder="Add an item"
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
            />
            <Button type="submit" variant="outline">
              Add
            </Button>
          </form>
          <div className="no-print mt-2.5 grid grid-cols-[minmax(0,1fr)_auto] gap-2.5">
            <Input
              type="search"
              aria-label="Find an item"
              placeholder="Find an item"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <Button variant="outline" aria-pressed={editing} onClick={() => setEditing((v) => !v)}>
              {editing ? "Done" : "Edit"}
            </Button>
          </div>
          <div className="tabline no-print mt-4" role="group" aria-label="Show">
            {(
              [
                ["all", "Everything"],
                ["unpacked", "Still to pack"],
                ["packed", "Packed"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filterBy === value}
                onClick={() => setFilterBy(value)}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredItems.length === 0 ? (
            <p className="py-8 text-muted-foreground">
              {searchTerm
                ? `Nothing called “${searchTerm}”.`
                : filterBy === "packed"
                  ? "Nothing packed yet."
                  : "All packed. Nothing left to do."}
            </p>
          ) : (
            <div className="rows">
              {Object.entries(itemsByCategory).map(([category, shown]) => {
                const open =
                  !collapsedCategories.has(category) || !!searchTerm || filterBy !== "all";
                return (
                  <section key={category}>
                    <h2>
                      <button
                        type="button"
                        className="pack-head"
                        aria-expanded={open}
                        onClick={() => toggleCategory(category)}
                      >
                        {category === ID_CATEGORY ? "Documents" : category}
                        <span>
                          {shown.filter((i) => i.packed).length} of {shown.length}
                          {open ? (
                            <ChevronDown aria-hidden="true" />
                          ) : (
                            <ChevronRight aria-hidden="true" />
                          )}
                        </span>
                      </button>
                    </h2>
                    {open && (
                      <Reorder.Group
                        axis="y"
                        values={shown}
                        onReorder={(next) => handleReorderCategory(category, next as PackingItem[])}
                        className="pb-4"
                      >
                        {shown.map((item, i) => {
                          const at = items.indexOf(item);
                          return (
                            <SortablePackingItem
                              // Not the position: moving a row must not remount it and lose focus.
                              key={`${item.name}-${shown.slice(0, i).filter((s) => s.name === item.name).length}`}
                              item={item}
                              editing={editing}
                              onToggle={(row) => handleToggle(at, row)}
                              onRename={(name) => handleRename(at, name)}
                              onDelete={() => handleDelete(at)}
                              onQuantity={(qty) => handleQuantityChange(at, qty)}
                              onMove={(by) => moveItem(category, shown, item, by)}
                            />
                          );
                        })}
                      </Reorder.Group>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {dirty && (
        <div className="save-bar no-print">
          <p role="status">You have unsaved changes.</p>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "Saving" : "Save list"}
          </Button>
        </div>
      )}

      <Dialog open={isTemplateModalOpen} onOpenChange={setIsTemplateModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Templates</DialogTitle>
            <DialogDescription>Keep a list to start your next trip with.</DialogDescription>
          </DialogHeader>
          {templatesFailed && !templates && (
            <Failed what="Your templates" onRetry={loadTemplates} />
          )}
          {templates && templates.length > 0 && (
            <ul className="rows">
              {templates.map((t: any) => (
                <li key={getId(t)} className="flex items-center gap-2.5 py-2.5">
                  <span className="min-w-0 flex-1 font-semibold">{t.name}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setIsTemplateModalOpen(false);
                      setTemplateToLoad(t);
                    }}
                  >
                    Use
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete ${t.name}`}
                    onClick={() => deleteTemplateMutation.mutate(getId(t))}
                  >
                    Delete
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveTemplate();
            }}
          >
            <Field id="template-name" label="Save this list as">
              <Input
                id="template-name"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="Beach weekend"
              />
            </Field>
            <Button type="submit" disabled={!templateName || createTemplateMutation.isPending}>
              {createTemplateMutation.isPending ? "Saving" : "Save template"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!templateToLoad}
        onOpenChange={(open) => !open && setTemplateToLoad(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Switch to {templateToLoad?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It replaces the items you have now. Your documents stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my list</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (templateToLoad) handleLoadTemplate(templateToLoad);
                setTemplateToLoad(null);
              }}
            >
              Use template
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
