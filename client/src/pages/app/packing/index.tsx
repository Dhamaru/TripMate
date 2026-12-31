import { useSearch } from "wouter";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { useAuth } from "@/hooks/useAuth";
import { useCountriesOf, useCountryOf } from "@/hooks/useCountryOf";
import { cityNames, short } from "@shared/places";
import { useToast } from "@/hooks/use-toast";
import {
  editPacking,
  findList,
  openPacking,
  savePacking,
  usePackingSaves,
  type Fresh,
} from "@/lib/packingSaves";
import { usePresence } from "@/hooks/usePresence";
import { useSocket } from "@/hooks/useSocket";
import { reducedMotion } from "@/lib/mapPopup";
import { apiRequest, throwIfResNotOk } from "@/lib/queryClient";
import { SEASONS, seasonFor, type Season } from "@/lib/season";
import { fetchWeather } from "@/lib/weather";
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

/** Only for leaving the country: not in a list for any trip, or for one within India. */
const ABROAD_ONLY = new Set([
  "Passport",
  "COVID / Vaccination Certificate",
  "Country-specific Visas",
]);
// Where those are kept once saved from a trip abroad, so a trip within India can leave
// them out. Lists saved before this have them under ID_CATEGORY, and always show them.
const ABROAD_CATEGORY = "Documents for abroad";
const forAbroad = (i: PackingItem) => i.category === ABROAD_CATEGORY && ABROAD_ONLY.has(i.name);

/** The heading an item is under. Both other names belong with the documents. */
const groupOf = (i: PackingItem) =>
  i.category === "Documents" || forAbroad(i) ? ID_CATEGORY : i.category || "Misc";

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

const DOC_NAMES = new Set(MANDATORY_ITEMS.map((i) => i.name));
/** One of our own documents, kept inside a season's list by older versions of this page. */
const isDoc = (i: PackingItem) => !!i.is_mandatory && DOC_NAMES.has(i.name);
/** Atlas marks its essentials the same way as documents, so those used to be left out. */
const shownGear = (all: PackingItem[]): PackingItem[] =>
  all.filter((i) => !isDoc(i)).map((i) => (i.is_mandatory ? { ...i, is_mandatory: false } : i));

export default function PackingChecklist() {
  const { toast } = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  /** The season tapped for each trip, which wins over the one worked out below. */
  const [tapped, setTapped] = useState<Record<string, Season>>({});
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

  const search = useSearch();
  // Deep-linked from a trip's own page (?tripId=...) — pre-select it
  // instead of leaving the user to hunt for it in the dropdown.
  useEffect(() => {
    const tripId = new URLSearchParams(search).get("tripId");
    if (tripId && userTrips?.some((t) => getId(t) === tripId)) {
      setSelectedTripId(tripId);
    }
  }, [userTrips, search]);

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
  usePresence(selectedTripId !== "none" ? selectedTripId : "", () => {
    void queryClient.invalidateQueries({ queryKey: ["/api/v1/packing-lists"] });
  });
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

  const selectedTrip = userTrips?.find((t) => getId(t) === selectedTripId);
  const destination = selectedTrip?.destination ?? "";
  const place = useCountryOf(destination, !!destination);
  // Any city abroad needs the passport, not only the first.
  const others = useCountriesOf(selectedTrip ? cityNames(selectedTrip).slice(1) : [], true);
  const activeSeason = tapped[selectedTripId] ?? seasonFor(place.lat, selectedTrip?.startDate);

  // Trip lists by trip, the others by season. Each saves itself (lib/packingSaves.ts).
  const slot = selectedTripId !== "none" ? `trip:${selectedTripId}` : `season:${activeSeason}`;
  const currentList = findList(packingLists, slot);
  // One Documents list for every season and trip: see DOCUMENTS_SEASON above.
  const documentsList = findList(packingLists, "docs");
  const { drafts, state: saveState } = usePackingSaves();
  useEffect(() => openPacking(getId(user)), [user]);

  const freshGear = useMemo<Fresh>(() => {
    const trip = userTrips?.find((t) => getId(t) === selectedTripId);
    const name = selectedTripId !== "none" ? trip?.destination || "Trip" : activeSeason;
    return {
      name: `${name} Packing List`,
      season: activeSeason,
      ...(selectedTripId !== "none" && { tripId: selectedTripId }),
      items: SEASONAL_DEFAULTS[activeSeason].map((i) => ({ ...i, quantity: 1, packed: false })),
    };
  }, [userTrips, selectedTripId, activeSeason]);
  // When the lookup can't say, they stay: better one too many than no passport.
  const abroad = !!destination && [place, ...others].some((p) => !p.isFetching && p.code !== "IN");
  // A new list waits for the season, so it can't swap items as you tick one.
  const starting = place.isFetching && !currentList && !drafts[slot] && !tapped[selectedTripId];

  // The first Documents list takes over the ticks from older lists, which had
  // these items inside each season's own list.
  const freshDocs = useMemo<Fresh>(() => {
    const old = (packingLists ?? []).flatMap((l) => l.items.filter(isDoc));
    const had = new Set(old.map((i) => i.name));
    const ticked = new Set(old.filter((i) => i.packed).map((i) => i.name));
    return {
      name: "Travel Documents",
      season: DOCUMENTS_SEASON,
      items: MANDATORY_ITEMS.filter((i) => !ABROAD_ONLY.has(i.name) || had.has(i.name)).map(
        (i) => ({
          ...i,
          quantity: 1,
          packed: ticked.has(i.name),
          category: ID_CATEGORY,
        }),
      ),
    };
  }, [packingLists]);

  const wholeGear = drafts[slot]?.items ?? currentList?.items ?? freshGear.items;
  const wholeDocs = drafts.docs?.items ?? documentsList?.items ?? freshDocs.items;
  const docs = useMemo<PackingItem[]>(() => {
    const shown = wholeDocs.filter((i) => abroad || !forAbroad(i));
    if (!abroad) return shown;
    const missing = MANDATORY_ITEMS.filter(
      (i) => ABROAD_ONLY.has(i.name) && !shown.some((d) => d.name === i.name),
    );
    return [
      ...shown,
      ...missing.map((i) => ({ ...i, quantity: 1, packed: false, category: ABROAD_CATEGORY })),
    ];
  }, [wholeDocs, abroad]);
  const gear = useMemo(() => shownGear(wholeGear), [wholeGear]);
  const items = useMemo(
    () => [...docs.map((i) => (i.is_mandatory ? i : { ...i, is_mandatory: true })), ...gear],
    [docs, gear],
  );
  // Two ticks can land before the page has redrawn once: each builds on the last.
  const latest = useRef<PackingItem[]>(items);
  latest.current = items;

  const editGear = (at: string, fresh: Fresh, change: (gear: PackingItem[]) => PackingItem[]) =>
    editPacking(at, fresh, (all) => [...all.filter(isDoc), ...change(shownGear(all))]);

  // Every change works on the whole page's items; only the list it touched is saved.
  const updateLocalItems = (newItems: PackingItem[]) => {
    const was = latest.current;
    latest.current = newItems;
    const part = (all: PackingItem[], docs: boolean) =>
      all.filter((i) => !!i.is_mandatory === docs);
    const differs = (docs: boolean) => {
      const [a, b] = [part(was, docs), part(newItems, docs)];
      return a.length !== b.length || a.some((item, i) => item !== b[i]);
    };
    // The ones this trip leaves out stay in the list, ticks and all.
    if (differs(true))
      editPacking("docs", freshDocs, (all) => [
        ...part(newItems, true),
        ...all.filter((i) => !abroad && forAbroad(i)),
      ]);
    if (differs(false)) editGear(slot, freshGear, () => part(newItems, false));
  };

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
        if (!abroad && isDoc(item) && ABROAD_ONLY.has(item.name)) return;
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

  const handleQuantityChange = (index: number, newQty: number) => {
    const newItems = [...items];
    newItems[index] = { ...newItems[index], quantity: newQty };
    updateLocalItems(newItems);
  };

  const suitcase = useRef<SVGSVGElement>(null);
  const handleToggle = (index: number, row: Element | null) => {
    const newItems = latest.current.map((item, i) =>
      i === index ? { ...item, packed: !item.packed } : item,
    );
    if (newItems[index].packed) hop(row, suitcase.current, newItems[index].name);
    updateLocalItems(newItems);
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
    if (currentList) duplicateListMutation.mutate(getId(currentList));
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
      // A template keeps a copy of the documents, and yours stay as they are.
      ...template.items.filter((i: any) => !isDoc(i)).map((i: any) => ({ ...i, packed: false })),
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
      // A trip abroad already shows the rest.
      ...MANDATORY_ITEMS.filter((i) => !ABROAD_ONLY.has(i.name)).map((i) => ({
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
          const cities = cityNames(trip);
          toast({
            title: `Checking the weather in ${cities.map(short).join(", ")}`,
          });
          // One city not answering is no reason to forget the others.
          const answers = (await Promise.allSettled(cities.map((c) => fetchWeather(c)))).flatMap(
            (a) => (a.status === "fulfilled" ? [a.value] : []),
          );
          if (!answers.length) throw new Error("no weather for any city");
          const now = answers.map((data) => ({
            cond: String(data?.current?.condition || "").toLowerCase(),
            temp: Number(data?.current?.temperature ?? 22),
          }));

          const weatherAdditions: { name: string; category: string }[] = [];

          if (now.some(({ cond }) => cond.includes("rain") || cond.includes("drizzle"))) {
            weatherAdditions.push(
              { name: "Umbrella", category: "Weather Gear" },
              { name: "Raincoat / Poncho", category: "Weather Gear" },
              { name: "Waterproof Shoes", category: "Footwear" },
            );
          }
          if (now.some(({ temp }) => temp < 15)) {
            weatherAdditions.push(
              { name: "Heavy Jacket", category: "Clothing" },
              { name: "Gloves", category: "Accessories" },
              { name: "Warm Beanie", category: "Accessories" },
            );
          }
          if (now.some(({ temp }) => temp > 28)) {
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
    const at = index - docs.length;
    updateLocalItems(items.filter((_, i) => i !== index));
    toast({
      title: `${gone.name} deleted`,
      action: (
        <ToastAction
          altText={`Put ${gone.name} back`}
          data-testid="undo-delete-item"
          // Another list may be open by now: it goes back where it came from.
          onClick={() =>
            editGear(slot, freshGear, (list) => [...list.slice(0, at), gone, ...list.slice(at)])
          }
        >
          Undo
        </ToastAction>
      ),
    });
  };

  const handleAdd = () => {
    if (!newItemName.trim() || starting) return;
    const newItem: IPackingListItem = {
      name: newItemName.trim(),
      quantity: 1,
      packed: false,
      category: "Misc",
    };
    updateLocalItems([...items, newItem]);
    setNewItemName("");
    // Whatever would hide it goes: a search, a filter, its group being closed.
    setSearchTerm("");
    setFilterBy("all");
    setCollapsedCategories((now) => new Set([...now].filter((c) => c !== "Misc")));
    showAdded.current = true;
  };
  const showAdded = useRef(false);
  const miscGroup = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = showAdded.current && miscGroup.current?.querySelector(".pack-item:last-child");
    if (!row) return;
    showAdded.current = false;
    row.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "instant" : "smooth" });
  });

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
      if (groupOf(item) === category && inThisDrag.has(item)) {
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
      const cat = groupOf(item);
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

  const setAll = (packed: boolean) => {
    const now = items.map((i) => ({ ...i, packed }));
    updateLocalItems(now);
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
            {!currentList && !documentsList && !Object.keys(drafts).length && (
              <p className="mt-2 text-muted-foreground">
                A list to start from. Tick or change anything and it saves itself.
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
                  onClick={() => setTapped((all) => ({ ...all, [selectedTripId]: season }))}
                >
                  {season}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button variant="outline" onClick={handleSmartSuggest} disabled={starting}>
                Suggest items
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" disabled={starting}>
                    More
                  </Button>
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
            <Button type="submit" variant="outline" disabled={starting}>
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

          <div className="pack-saved no-print" role="status" data-state={saveState}>
            {saveState === "idle" && "Changes save themselves"}
            {saveState === "saving" && "Saving"}
            {saveState === "saved" &&
              (items.length > 0 && packedCount === items.length
                ? "All packed. You're ready to go."
                : "Saved")}
            {saveState === "refused" && "Only people who can edit this trip can change its list"}
            {saveState === "failed" && (
              <>
                Couldn't save
                <button type="button" className="btn btn-sm" onClick={() => void savePacking()}>
                  Retry
                </button>
              </>
            )}
          </div>

          {starting ? (
            <Still label="Starting your list" />
          ) : filteredItems.length === 0 ? (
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
                  <section key={category} ref={category === "Misc" ? miscGroup : undefined}>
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
