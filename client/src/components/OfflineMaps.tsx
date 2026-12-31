import { ToolAbout } from "@/components/page/ToolAbout";
import { useEffect, useRef, useState } from "react";
import { ConfirmDeleteButton } from "@/components/ConfirmDeleteButton";
import { Failed, Field, PageHead } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useMapTilesNotice } from "@/components/MapTilesNotice";
import { DownloadArea } from "@/components/maps/DownloadMap";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NamePromptDialog } from "@/components/ui/NamePromptDialog";
import { useToast } from "@/hooks/use-toast";
import { useTheme } from "@/components/layout/ThemeProvider";
import {
  computeTileUrls,
  downloadTiles,
  deleteTiles,
  formatBytes,
  TILE_CACHE_NAME,
  matchTile,
  exportRegionToImage,
  saveBlobToDevice,
} from "@/lib/offlineTiles";
import { directionsUrl } from "@/lib/directions";
import { ConfirmRemove } from "@/components/maps/ConfirmRemove";
import { LiveDirections } from "@/components/maps/LiveDirections";
import { PlaceBox } from "@/components/maps/PlaceBox";
import { useFollowMe } from "@/hooks/useFollowMe";
import { useLiveDirections } from "@/hooks/useLiveDirections";
import { useTripDestinationCoords } from "@/hooks/useTripDestinationCoords";
import {
  goTo,
  markerIcon,
  pinPlace,
  popupButton,
  popupDirections,
  popupLine,
  popupRemove,
  popupsInSheet,
  reducedMotion,
  setDark,
  setTiles,
  type MapPictures,
  type FoundPlace,
  type MapStyle,
} from "@/lib/leafletMap";
import { apiRequest } from "@/lib/queryClient";
import { useUserLocation } from "@/hooks/useUserLocation";
import { useQuery } from "@tanstack/react-query";
import { cityToday } from "@shared/places";
import type { Trip } from "@shared/schema";
import L from "leaflet";

const REGION_RADIUS_DEG = 0.05; // ~5.5km — matches the padding used in openOfflineMap's bounds
const REGION_ZOOM_MIN = 12;
const REGION_ZOOM_MAX = 15;
// These are the old picture maps: no new ones, but those people already have
// stay on the device, open, and can be deleted. New downloads are DownloadArea.
const CAN_DOWNLOAD: boolean = false;
const STALE_AFTER_MS = CAN_DOWNLOAD ? 30 * 24 * 60 * 60 * 1000 : Infinity;
interface MapRegion {
  id: string;
  name: string;
  country: string;
  bytes: number;
  tileUrls: string[];
  downloaded: boolean;
  downloading: boolean;
  progress: number;
  lat: number;
  lng: number;
  zoom: number;
  downloadedAt?: number;
}

interface PlaceResult {
  id: string;
  name: string;
  displayName: string;
  // The real, human-readable street address (Google's formatted_address,
  // or Nominatim's display_name for geocode-sourced results) -- distinct
  // from `displayName`, which the backend's /places/search sets to just
  // the place NAME when one exists (places.routes.ts: `p.name ||
  // p.formatted_address`), so it duplicated the name instead of showing a
  // real address next to it.
  address?: string;
  lat: number;
  lon: number;
  category?: string;
  type?: string;
  name_en?: string;
  name_local?: string;
  transliteration?: string;
  road?: string;
  city?: string;
  country?: string;
  postcode?: string;
}

interface CustomPin {
  id: string;
  lat: number;
  lng: number;
  name: string;
  note?: string;
  color: string;
}

/** What saving a place needs. A saved place is the pin with its name at its spot. */
type Spot = { lat: number; lon: number; name: string };
const isAt = (pin: CustomPin, p: Spot) =>
  pin.name === p.name.trim() &&
  Math.abs(pin.lat - p.lat) < 1e-6 &&
  Math.abs(pin.lng - p.lon) < 1e-6;
const spotKey = (p: Spot) => `${p.lat},${p.lon},${p.name}`;

const STORAGE_KEY = "tripmate_offlinemaps_v2";
const PINS_STORAGE_KEY = "tripmate_custom_pins_v2"; // Sync versioning

/** Moves the map so a pop-up opens below the map buttons, which wrap on a phone. */
const CLEAR_OF_BUTTONS: L.PopupOptions = {
  autoPanPaddingTopLeft: [12, 112],
  autoPanPaddingBottomRight: [12, 8],
  maxWidth: 240,
};

export function OfflineMaps() {
  const [activeTab, setActiveTab] = useState<"explore" | "navigation" | "saved">("explore");
  // The map initializes at a world view (zoom 2) while waiting on
  // geolocation to resolve (or its fallback to fire) — at that zoom level
  // OSM tiles are mostly featureless landmass fill, and the dark-mode
  // invert() filter turns that into what a real-user QA pass correctly
  // flagged as "unreadable black continents". It was never a permanent
  // state (geolocation resolves or times out within ~5s either way), but
  // showing it at all reads as broken. Cover it with a normal loading
  // state until the map actually has something worth looking at.
  const [mapReady, setMapReady] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const { theme } = useTheme();
  const [darkMode, setDarkMode] = useState(theme === "dark");
  // "topo" (OpenTopoMap, offline-downloadable) vs "street" (OpenFreeMap, online
  // only -- see STREET_TILE_URL's comment above). Forced back to "topo"
  // whenever an offline region is entered, below.
  const [mapStyle, setMapStyle] = useState<MapStyle>("street");
  const mapStyleMountedRef = useRef(false);
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [removingPin, setRemovingPin] = useState<CustomPin | null>(null);
  const [pendingPinCenter, setPendingPinCenter] = useState<{ lat: number; lng: number } | null>(
    null,
  );
  const tileLayerRef = useRef<MapPictures | null>(null);
  const { watchTiles, notice: tilesNotice } = useMapTilesNotice();
  const [offlineModeRegion, setOfflineModeRegion] = useState<MapRegion | null>(null);

  useEffect(() => {
    setDarkMode(theme === "dark");
  }, [theme]);

  function openOfflineMap(region: MapRegion) {
    const map = mapInstanceRef.current;
    if (!map) return;

    // Simulate restricting map to this region
    const bounds = L.latLngBounds(
      [region.lat - 0.05, region.lng - 0.05],
      [region.lat + 0.05, region.lng + 0.05],
    );

    map.setMaxBounds(bounds.pad(0.5)); // Allow a little padding buffer
    map.fitBounds(bounds);
    map.setMinZoom(11); // Don't allow zooming out too far

    setOfflineModeRegion(region);
    // Cached tiles only exist for the offline-downloadable style -- force
    // back to it so entering an offline region never lands on a style that
    // can only be a wall of cache misses here.
    setMapStyle("topo");
    window.scrollTo({ top: 0, behavior: "smooth" });

    // "Downloaded" here only means it was written to Cache Storage at
    // download time — the browser can evict it under storage pressure, or
    // the user can clear site data, and the region's saved state has no
    // way to know that happened. Spot-check one tile so a since-evicted
    // "downloaded" region doesn't silently show blank squares offline with
    // no explanation.
    if (region.downloaded && region.tileUrls?.[0] && !navigator.onLine) {
      matchTile(region.tileUrls[0])
        .then((hit) => {
          if (!hit) {
            toast({
              title: "This map was cleared from your device",
              description: "Your browser removed it to free up space.",
              variant: "destructive",
            });
          }
        })
        .catch(() => {});
    }
  }

  function exitOfflineMap() {
    const map = mapInstanceRef.current;
    if (!map) return;

    map.setMaxBounds([
      [-90, -180],
      [90, 180],
    ]); // Clear restriction (World bounds)
    map.setMinZoom(2);
    map.setView([20, 0], 2);
    setOfflineModeRegion(null);
    setMapStyle("street");
  }

  // Custom Pins State — backed by the server (userId-scoped) so pins sync
  // across devices/browsers instead of living only in this browser's
  // localStorage, which silently lost pins on clearing site data, a
  // private window, or switching devices.
  const [customPins, setCustomPins] = useState<CustomPin[]>([]);
  const [pinsState, setPinsState] = useState<"loading" | "ready" | "failed">("loading");
  const [pinsTry, setPinsTry] = useState(0);

  useEffect(() => {
    (async () => {
      setPinsState("loading");
      try {
        const res = await apiRequest("GET", "/api/v1/map-pins");
        if (!res.ok) return setPinsState("failed");
        const serverPins: CustomPin[] = await res.json();

        if (serverPins.length === 0) {
          // One-time migration: a pre-existing localStorage-only user might
          // have real pins that predate this backend. Upload them once,
          // then stop reading from localStorage entirely.
          let localPins: CustomPin[] = [];
          try {
            const raw = localStorage.getItem(PINS_STORAGE_KEY);
            localPins = raw ? JSON.parse(raw) : [];
          } catch {
            /* ignore */
          }
          if (localPins.length > 0) {
            const migrated: CustomPin[] = [];
            for (const p of localPins) {
              try {
                const r = await apiRequest("POST", "/api/v1/map-pins", {
                  lat: p.lat,
                  lng: p.lng,
                  name: p.name,
                  note: p.note,
                  color: p.color,
                });
                if (r.ok) migrated.push(await r.json());
              } catch {
                /* skip pins that fail to migrate */
              }
            }
            setCustomPins(migrated);
            setPinsState("ready");
            localStorage.removeItem(PINS_STORAGE_KEY);
            return;
          }
        }
        // A pin dropped while the list was failing is already on the server.
        setCustomPins(serverPins);
        setPinsState("ready");
      } catch {
        setPinsState("failed");
      }
    })();
  }, [pinsTry]);

  // Tile URLs belonging to regions that just aged past STALE_AFTER_MS on this
  // load — stashed here so a mount-time effect can actually evict them from
  // Cache Storage. Cache eviction is async and can't happen inside the
  // synchronous useState initializer below.
  const staleTileUrlsToPurgeRef = useRef<string[]>([]);
  // Region id currently being zipped for "Save to device" — one at a time,
  // since zipping hundreds of tiles in memory is the expensive part.
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState(0);

  const [mapRegions, setMapRegions] = useState<MapRegion[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Array<Partial<MapRegion> & { size?: string }>;
        const now = Date.now();

        // ── OSM / MapTiler / CARTO → OpenTopoMap URL migration ──────────────
        // Tile URLs saved from older sessions pointed at any of three
        // abandoned providers (see the OpenTopoMap comment above). Rewrite
        // them to the equivalent OpenTopoMap URL (same z/x/y coords) so
        // previously downloaded regions don't go blank after the switch.
        const osmRe = /^https:\/\/tile\.openstreetmap\.org\/(\d+)\/(\d+)\/(\d+)\.png$/;
        const maptilerRe =
          /^https:\/\/api\.maptiler\.com\/maps\/streets-v2(-dark)?\/(\d+)\/(\d+)\/(\d+)\.png/;
        const cartoRe =
          /^https:\/\/[a-d]\.basemaps\.cartocdn\.com\/(?:light|dark)_all\/(\d+)\/(\d+)\/(\d+)\.png$/;
        function migrateUrl(url: string): string {
          const osmM = url.match(osmRe);
          if (osmM) {
            const [, z, x, y] = osmM;
            return `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`;
          }
          const mtM = url.match(maptilerRe);
          if (mtM) {
            const [, , z, x, y] = mtM;
            return `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`;
          }
          const cartoM = url.match(cartoRe);
          if (cartoM) {
            const [, z, x, y] = cartoM;
            return `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`;
          }
          return url;
        }
        // ────────────────────────────────────────────────────────────────────

        return parsed.map((r) => {
          // Regions saved before real tile caching (or downloaded >30 days
          // ago) have no actual cached tiles — don't claim they're offline.
          const hasRealTiles = Array.isArray(r.tileUrls) && r.tileUrls.length > 0;
          const isStale = !r.downloadedAt || now - r.downloadedAt > STALE_AFTER_MS;
          const stillDownloaded = !!r.downloaded && hasRealTiles && !isStale;
          if (hasRealTiles && isStale) {
            staleTileUrlsToPurgeRef.current.push(...r.tileUrls!);
          }
          // Migrate any stored OSM tile URLs to CARTO before hydrating state.
          const migratedUrls = stillDownloaded ? r.tileUrls!.map(migrateUrl) : [];
          return {
            id: r.id!,
            name: r.name!,
            country: r.country || "",
            bytes: typeof r.bytes === "number" ? r.bytes : 0,
            tileUrls: migratedUrls,
            downloaded: stillDownloaded,
            downloading: false,
            progress: stillDownloaded ? 100 : 0,
            lat: r.lat!,
            lng: r.lng!,
            zoom: r.zoom ?? 12,
            downloadedAt: stillDownloaded ? r.downloadedAt : undefined,
          };
        });
      }
    } catch {}
    return [];
  });

  // Evict cache entries for regions that aged out on this load, or the tiles stay in Cache Storage forever.
  useEffect(() => {
    if (staleTileUrlsToPurgeRef.current.length > 0) {
      deleteTiles(staleTileUrlsToPurgeRef.current);
      staleTileUrlsToPurgeRef.current = [];
    }
  }, []);

  const [placesResults, setPlacesResults] = useState<PlaceResult[]>([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [placesError, setPlacesError] = useState<string | null>(null);
  const [placesSearched, setPlacesSearched] = useState(false);
  /** The searched place the offline block would download. */
  const [area, setArea] = useState<{ name: string; lat: number; lon: number } | null>(null);
  // Maps here is a standalone, not-tied-to-one-trip page — bias search
  // toward wherever the user actually is, not a trip's destination (that
  // biasing happens in TripMap.tsx, which is opened from within a trip).
  // Named distinctly from the `userLocation` nav-tracking state below —
  // that one is live GPS during turn-by-turn navigation, this is a single
  // cached read used only to rank search results.
  const searchBiasLocation = useUserLocation();
  const [suggestions, setSuggestions] = useState<PlaceResult[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [total, setTotal] = useState(0);

  // Directions
  const [selectedPlace, setSelectedPlace] = useState<FoundPlace | null>(null);
  const [navDestInput, setNavDestInput] = useState("");
  // Filters
  const [filters, setFilters] = useState({
    food: true,
    hotel: true,
    sights: true,
  });

  const suggestTimerRef = useRef<number | null>(null);
  const { toast } = useToast();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  /** The places found, each with its own pin. */
  const resultsRef = useRef<L.LayerGroup | null>(null);
  const resultPins = useRef(new Map<string, L.Marker>());
  const searchRef = useRef(0);
  /** The saved pins, by id. */
  const pinMarkersRef = useRef(new Map<string, L.Marker>());
  /** Where directions are going: the only pin on the map while they run. */
  const goalRef = useRef<L.Marker | null>(null);
  /** The marked pin: a result's id, a saved pin's id, or "to" for the Directions tab's. */
  const [picked, setPicked] = useState<string | null>(null);
  /** Places being saved right now, so a second tap doesn't save them twice. */
  const [saving, setSaving] = useState<string[]>([]);
  /** The Save pin buttons in pop-ups, which are built once and outlive a render. */
  const saveButtons = useRef(new Map<HTMLButtonElement, Spot>());
  const placesAbortRef = useRef<AbortController | null>(null);
  // Guards the auto-fit-to-pins below to run at most once per session —
  // otherwise saving a new pin (which also updates customPins) would yank
  // the view away from wherever the user just navigated to.
  const pinsFitOnceRef = useRef(false);

  // Persist regions & pins
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(mapRegions));
    } catch {}
  }, [mapRegions]);

  useEffect(() => {
    refreshPinMarkers();

    // Root cause of "I can't see my saved pins after reload" (live-verified:
    // the /api/v1/map-pins backend itself round-trips correctly — create,
    // then a fresh GET, both return the pin). The markers WERE being added
    // to the map; they just landed off-screen, because the map always
    // re-centers on the user's current geolocation (or a fallback region)
    // on load, entirely independent of where any saved pins actually are.
    // A pin saved in Kyoto is invisible if you reload this page from home.
    // Fix: once pins are loaded and the map exists, fit the view to them —
    // guarded to fire only once per session so adding a new pin later
    // doesn't yank the view away from wherever the user is currently
    // looking.
    const map = mapInstanceRef.current;
    if (map && customPins.length > 0 && !pinsFitOnceRef.current) {
      pinsFitOnceRef.current = true;
      if (customPins.length === 1) {
        map.setView([customPins[0].lat, customPins[0].lng], 14);
      } else {
        const bounds = L.latLngBounds(customPins.map((p) => [p.lat, p.lng] as [number, number]));
        map.fitBounds(bounds.pad(0.25));
      }
    }
  }, [customPins]);

  const savePin = async (p: Spot) => {
    const key = spotKey(p);
    if (saving.includes(key) || customPins.some((pin) => isAt(pin, p))) return;
    setSaving((all) => [...all, key]);
    try {
      const res = await apiRequest("POST", "/api/v1/map-pins", {
        lat: p.lat,
        lng: p.lon,
        name: p.name.trim().slice(0, 200),
        color: "#12100e",
      });
      if (!res.ok) throw new Error("create_failed");
      const saved: CustomPin = await res.json();
      // Your first pin is where you're already looking: the map stays put.
      pinsFitOnceRef.current = true;
      setCustomPins((prev) => [...prev, saved]);
    } catch {
      toast({
        title: "Pin not saved",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setSaving((all) => all.filter((k) => k !== key));
    }
  };
  const savePinRef = useRef(savePin);
  savePinRef.current = savePin;

  /** What a place's Save pin button says, and whether pressing it does anything. */
  const saveState = (p: Spot) =>
    customPins.some((pin) => isAt(pin, p))
      ? { text: "Saved", done: true }
      : { text: "Save pin", done: pinsState === "loading" || saving.includes(spotKey(p)) };

  const popupSave = (p: Spot) => {
    const button = popupButton("Save pin", () => {
      if (button.ariaDisabled !== "true") void savePinRef.current(p);
    });
    saveButtons.current.set(button, p);
    return button;
  };

  // Shared with the map-popup delete button below — pulled out so the new
  // Saved Pins list (real fix for "can't see/delete saved pins") uses the
  // exact same delete path instead of a second, divergent implementation.
  const handleDeletePin = async (id: string) => {
    try {
      const r = await apiRequest("DELETE", `/api/v1/map-pins/${id}`);
      if (!r.ok) throw new Error("delete_failed");
      setCustomPins((prev) => prev.filter((p) => p.id !== id));
      toast({ title: "Pin deleted" });
    } catch {
      toast({
        title: "Pin not deleted",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    }
  };

  const locatePin = (pin: CustomPin) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    setPicked(pin.id);
    goTo(map, [pin.lat, pin.lng], 15, pinMarkersRef.current.get(pin.id));
  };

  const refreshPinMarkers = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    pinMarkersRef.current.forEach((m) => m.remove());
    pinMarkersRef.current.clear();

    customPins.forEach((pin) => {
      // Build the popup as real DOM nodes with a bound listener instead of
      // an HTML string with an inline onclick= attribute — the CSP here has
      // no 'unsafe-inline' in script-src, so inline event handler attributes
      // are silently blocked by the browser. That made the Delete button
      // a no-op in production despite looking and rendering fine.
      const popupEl = document.createElement("div");
      const title = document.createElement("b");
      title.textContent = pin.name;
      popupEl.appendChild(title);
      if (pin.note) {
        popupEl.appendChild(document.createElement("br"));
        popupEl.appendChild(document.createTextNode(pin.note));
      }
      popupEl.append(popupRemove("Remove pin", () => setRemovingPin(pin)));

      pinMarkersRef.current.set(
        pin.id,
        L.marker([pin.lat, pin.lng], { icon: markerIcon("pin"), title: pin.name })
          .addTo(map)
          .bindPopup(popupEl, CLEAR_OF_BUTTONS)
          .on("popupopen", () => setPicked(pin.id)),
      );
    });
  };

  const makeTileLayer = (map: L.Map) => {
    tileLayerRef.current = setTiles(map, mapStyle, watchTiles, tileLayerRef.current);
    setDark(map, darkMode);
  };

  // Initialize Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    // Leaflet wraps the world horizontally by default — at low zoom on a
    // wide viewport (exactly the container/breakpoint this component runs
    // at) that renders as multiple repeated copies of the world map side
    // by side instead of one. maxBounds + noWrap on the tile layer confine
    // it to a single instance of the world.
    const worldBounds: L.LatLngBoundsExpression = [
      [-90, -180],
      [90, 180],
    ];
    const map = L.map(mapContainerRef.current, {
      zoomControl: true,
      maxBounds: worldBounds,
      maxBoundsViscosity: 1.0,
    }).setView([20, 0], 2);

    map.attributionControl.setPrefix(false);
    popupsInSheet(map);
    makeTileLayer(map);

    mapInstanceRef.current = map;

    // Initial state: Prioritize Geolocation — but never override the
    // saved-pins auto-fit above (pinsFitOnceRef) if that already won the
    // race. Geolocation and the pins fetch are two independent network
    // calls; either can resolve first. If the user has saved pins, seeing
    // those on load matters more than centering on wherever they are right
    // now, and re-centering on geolocation after the pin-fit already ran
    // would just reintroduce the exact "can't see my pins" bug.
    // The page can be gone by the time the browser answers.
    const gone = () => mapInstanceRef.current !== map;
    const fallbackToDownloaded = () => {
      if (gone()) return;
      const downloadedRegion = mapRegions.find((r) => r.downloaded) ?? mapRegions[0];
      if (downloadedRegion && !pinsFitOnceRef.current) {
        map.setView([downloadedRegion.lat, downloadedRegion.lng], downloadedRegion.zoom);
      }
      setMapReady(true);
    };
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (gone()) return;
          // Auto-locate: Just center the map, don't add a marker until requested
          if (!pinsFitOnceRef.current) {
            map.setView([pos.coords.latitude, pos.coords.longitude], 13);
          }
          setMapReady(true);
        },
        fallbackToDownloaded, // Saying no to location is a choice, not an error.
        { enableHighAccuracy: true, timeout: 5000 },
      );
    } else {
      fallbackToDownloaded();
    }

    refreshPinMarkers();

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mapInstanceRef.current) setDark(mapInstanceRef.current, darkMode);
  }, [darkMode]);

  // Style IS a real layer swap (unlike dark mode above) -- these are two
  // genuinely different tile sets, not a CSS filter on the same one. Guarded
  // because every effect also fires once on mount:
  // without mapStyleMountedRef, this would immediately remove and recreate
  // the layer the init effect just added, firing a redundant duplicate
  // request for every tile already in flight on first load.
  useEffect(() => {
    if (!mapStyleMountedRef.current) {
      mapStyleMountedRef.current = true;
      return;
    }
    const map = mapInstanceRef.current;
    if (!map || !tileLayerRef.current) return;
    makeTileLayer(map);
  }, [mapStyle]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickPlace = (place: FoundPlace) => {
    setSelectedPlace(place);
    setArea(place);
    setPicked("to");
    const map = mapInstanceRef.current;
    if (!map) return;
    markerRef.current?.remove();
    markerRef.current = pinPlace(
      map,
      place,
      CLEAR_OF_BUTTONS,
      (at) => [popupSave(at)], // the form has the others
      setSelectedPlace, // where the pin was dragged to
    ).on("popupopen", () => setPicked("to"));
    goTo(map, [place.lat, place.lon], place.rough ? 17 : 14, markerRef.current);
  };

  const openDirections = () => {
    const typed = navDestInput.trim();
    if (!typed) return document.getElementById("maps-to")?.focus();
    const to = selectedPlace && typed === selectedPlace.name ? selectedPlace : typed;
    window.open(directionsUrl(to), "_blank", "noopener,noreferrer");
  };

  const follow = useFollowMe(mapInstanceRef);
  const live = useLiveDirections(mapInstanceRef, follow);
  // Pop-ups are built once and outlive a render.
  const liveRef = useRef(live);
  liveRef.current = live;
  const startDirections = () => {
    const typed = navDestInput.trim();
    if (selectedPlace && typed === selectedPlace.name) return live.start(selectedPlace);
    document.getElementById("maps-to")?.focus();
    if (typed) toast({ title: "Pick a place from the list first" });
  };

  // With location off, look around the trip you're on, or the next one.
  const { data: trips } = useQuery<Trip[]>({
    queryKey: ["/api/v1/trips"],
    enabled: searchBiasLocation === null,
  });
  const nextTrip = Array.isArray(trips)
    ? (trips.find((t) => t.status === "active") ??
      trips
        .filter((t) => t.endDate && new Date(t.endDate).getTime() > Date.now())
        .sort((a, b) => +new Date(a.startDate ?? 0) - +new Date(b.startDate ?? 0))[0])
    : undefined;
  const tripCoords = useTripDestinationCoords(nextTrip && cityToday(nextTrip));

  // --- Existing Fetch/Utility Logic (Briefly retained/adapted) --- //
  function parsePlaceItem(it: any): PlaceResult | null {
    if (!it) return null;
    const lat = Number(it.lat ?? it.latitude ?? it.location?.lat);
    const lon = Number(it.lon ?? it.longitude ?? it.location?.lng);
    if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
    // `it.address` is a string from /places/search but an object (city/country keys) from a Nominatim reverse-geocode.
    const isAddressObject = it.address && typeof it.address === "object";
    const address =
      typeof it.address === "string"
        ? it.address
        : it.display_name && it.display_name !== it.name
          ? it.display_name
          : undefined;
    return {
      id: `${lat}-${lon}-${Math.random()}`,
      name: it.name || it.display_name?.split(",")[0] || "Unknown",
      displayName: it.display_name ?? "Unknown Location",
      address,
      lat,
      lon,
      category: it.type,
      city: isAddressObject ? it.address.city : undefined,
      country: isAddressObject ? it.address.country : undefined,
    };
  }

  async function fetchPlaces(query: string) {
    if (!query || query.length < 2) return;
    const mine = ++searchRef.current; // a slower, older search must not replace a newer one
    setPlacesLoading(true);
    setPlacesError(null);
    try {
      // The backend's place search has no category filter — it's a raw text
      // search passthrough. The only way the Food/Hotels/Sights checkboxes can
      // actually affect results is by shaping the search text itself. When
      // every category (or none) is checked, search the plain query; when a
      // subset is checked, run one search per selected category and merge.
      const categoryTerms: Record<"food" | "hotel" | "sights", string> = {
        food: "restaurants",
        hotel: "hotels",
        sights: "tourist attractions",
      };
      const activeCategories = (Object.keys(filters) as Array<keyof typeof filters>).filter(
        (k) => filters[k],
      );
      const queries =
        activeCategories.length > 0 && activeCategories.length < 3
          ? activeCategories.map((c) => `${categoryTerms[c]} in ${query}`)
          : [query];

      const perQueryPageSize = Math.ceil(pageSize / queries.length);
      const biasParams = searchBiasLocation
        ? `&lat=${searchBiasLocation.lat}&lon=${searchBiasLocation.lon}`
        : "";
      const results = await Promise.all(
        queries.map(async (q) => {
          const res = await fetch(
            `/api/v1/places/search?q=${encodeURIComponent(q)}&page=${page}&pageSize=${perQueryPageSize}${biasParams}`,
          );
          if (!res.ok) throw new Error(`places ${res.status}`);
          const j = await res.json();
          return { items: Array.isArray(j?.items) ? j.items : [], total: j?.total || 0 };
        }),
      );

      if (mine !== searchRef.current) return;
      const seen = new Set<string>();
      const merged: PlaceResult[] = [];
      let totalCount = 0;
      for (const { items, total: t } of results) {
        totalCount += t;
        for (const it of items) {
          const parsedItem = parsePlaceItem(it);
          if (!parsedItem) continue;
          const key = `${parsedItem.lat.toFixed(4)},${parsedItem.lon.toFixed(4)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(parsedItem);
        }
      }

      setPlacesResults(merged);
      setTotal(totalCount);
      if (merged.length) setArea(merged[0]);
    } catch {
      if (mine !== searchRef.current) return;
      setPlacesError("Search didn't work. Check your connection and try again.");
      setPlacesResults([]);
    } finally {
      if (mine === searchRef.current) {
        setPlacesLoading(false);
        setPlacesSearched(true);
      }
    }
  }

  // Re-run the active search when the category filters change, so toggling a
  // checkbox after a search actually updates the results instead of doing nothing.
  useEffect(() => {
    if (searchQuery.trim().length >= 2) fetchPlaces(searchQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.food, filters.hotel, filters.sights]);

  // Generate MapRegion from a place
  function addPlaceAsRegion(p: PlaceResult) {
    setActiveTab("saved");
    if (mapRegions.some((r) => r.lat === p.lat && r.lng === p.lon)) return;
    const newRegion: MapRegion = {
      id: `place-${p.id}`,
      name: p.name,
      country: p.country || "",
      bytes: 0,
      tileUrls: [],
      downloaded: false,
      downloading: false,
      progress: 0,
      lat: p.lat,
      lng: p.lon,
      zoom: 12,
    };
    setMapRegions((prev) => [...prev, newRegion]);
  }

  // Every place found has a pin; Show goes to one of them.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    resultsRef.current?.remove();
    resultPins.current.clear();
    markerRef.current?.remove();
    markerRef.current = null;
    saveButtons.current.clear();
    setPicked(null);
    if (!placesResults.length) return;
    resultsRef.current = L.layerGroup().addTo(map);
    for (const p of placesResults) {
      const popup = document.createElement("div");
      popup.append(popupLine("strong", p.name));
      if (p.address) popup.append(popupLine("small", p.address));
      popup.append(
        popupSave(p),
        popupDirections(p, () => liveRef.current.start(p)),
      );
      resultPins.current.set(
        p.id,
        L.marker([p.lat, p.lon], { icon: markerIcon("place"), title: p.name })
          .addTo(resultsRef.current)
          .bindPopup(popup, CLEAR_OF_BUTTONS)
          .on("popupopen", () => setPicked(p.id)),
      );
    }
    map.fitBounds(L.latLngBounds(placesResults.map((p) => [p.lat, p.lon])), {
      paddingTopLeft: [60, 100],
      paddingBottomRight: [32, 24],
      maxZoom: 15,
      animate: false,
    });
  }, [placesResults]);

  // Which pins show: only where you're going during directions, only yours on Saved.
  // After the effects that make the pins.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const goal = live.to;
    const show = (layer: L.Layer | null | undefined, on: boolean) => {
      if (!layer || map.hasLayer(layer) === on) return;
      if (on) layer.addTo(map);
      else layer.remove();
    };
    show(resultsRef.current, !goal && activeTab !== "saved");
    show(markerRef.current, !goal && activeTab !== "saved");
    for (const pin of customPins) {
      // A saved result has one pin, not two on the same spot.
      const twin = activeTab !== "saved" && placesResults.some((p) => isAt(pin, p));
      show(pinMarkersRef.current.get(pin.id), !goal && !twin);
    }
    goalRef.current?.remove();
    goalRef.current = goal
      ? L.marker([goal.lat, goal.lon], { icon: markerIcon("place"), title: goal.name }).addTo(map)
      : null;

    const mark = (m: L.Marker | null | undefined, on: boolean) => {
      m?.getElement()?.classList.toggle("is-picked", on);
      m?.setZIndexOffset(on ? 1000 : 0);
    };
    for (const p of placesResults) {
      const m = resultPins.current.get(p.id);
      m?.setIcon(markerIcon(customPins.some((pin) => isAt(pin, p)) ? "pin" : "place"));
      mark(m, picked === p.id);
    }
    pinMarkersRef.current.forEach((m, id) => mark(m, picked === id));
    mark(markerRef.current, picked === "to");
    mark(goalRef.current, true);
  }, [activeTab, live.to, customPins, placesResults, selectedPlace, picked]);

  useEffect(() => {
    saveButtons.current.forEach((p, button) => {
      const { text, done } = saveState(p);
      button.textContent = text;
      button.ariaDisabled = String(done);
    });
  });

  function viewPlaceOnMap(p: PlaceResult) {
    setArea(p);
    setPicked(p.id);
    const map = mapInstanceRef.current;
    if (map) goTo(map, [p.lat, p.lon], 15, resultPins.current.get(p.id));
  }

  const downloadingRef = useRef<Set<string>>(new Set());

  async function downloadMap(regionId: string) {
    if (downloadingRef.current.has(regionId)) return; // Prevent double clicks
    const region = mapRegions.find((r) => r.id === regionId);
    if (!region) return;

    downloadingRef.current.add(regionId);
    setMapRegions((prev) =>
      prev.map((r) => (r.id === regionId ? { ...r, downloading: true, progress: 0 } : r)),
    );

    const urls = computeTileUrls(
      region.lat,
      region.lng,
      REGION_RADIUS_DEG,
      REGION_ZOOM_MIN,
      REGION_ZOOM_MAX,
      darkMode,
    );

    try {
      const bytes = await downloadTiles(urls, (done, total) => {
        setMapRegions((prev) =>
          prev.map((r) =>
            r.id === regionId ? { ...r, progress: Math.round((done / total) * 100) } : r,
          ),
        );
      });

      setMapRegions((prev) =>
        prev.map((r) =>
          r.id === regionId
            ? {
                ...r,
                downloading: false,
                downloaded: true,
                progress: 100,
                bytes,
                tileUrls: urls,
                downloadedAt: Date.now(),
              }
            : r,
        ),
      );
      toast({
        title: `${region.name} works offline now`,
      });
    } catch (e) {
      setMapRegions((prev) =>
        prev.map((r) => (r.id === regionId ? { ...r, downloading: false, progress: 0 } : r)),
      );
      toast({
        title: "Map not downloaded",
        description: e instanceof Error ? e.message : "Check your connection and try again.",
        variant: "destructive",
      });
    } finally {
      downloadingRef.current.delete(regionId);
    }
  }

  async function deleteMap(regionId: string) {
    const region = mapRegions.find((r) => r.id === regionId);
    downloadingRef.current.delete(regionId);

    if (region?.tileUrls?.length) {
      await deleteTiles(region.tileUrls);
    }

    setMapRegions((prev) => prev.filter((r) => r.id !== regionId));
    toast({ title: "Map deleted" });
  }

  // Stitches an already-downloaded region into one real .png file the
  // browser saves to the device's Downloads folder — unlike the Cache
  // Storage the "Download" button above writes to, this is a real file the
  // user can see in their file manager, move, or share, and it survives
  // clearing site data. First version zipped the raw tile files; live
  // feedback was that a folder of small tile images (even inside one .zip)
  // wasn't what "download the map" meant — a single picture of the region
  // is. Uses REGION_ZOOM_MAX for real street-level detail rather than the
  // region's stored zoom (usually 12, the initial search zoom — a nearly
  // blank overview at that level).
  async function exportRegion(regionId: string) {
    const region = mapRegions.find((r) => r.id === regionId);
    if (!region) return;
    setExportingId(regionId);
    setExportProgress(0);
    try {
      const blob = await exportRegionToImage(
        region,
        REGION_RADIUS_DEG,
        REGION_ZOOM_MAX,
        darkMode,
        (done, total) => setExportProgress(Math.round((done / total) * 100)),
      );
      const safeName = region.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
      saveBlobToDevice(blob, `TripMate-${safeName || "region"}.png`);
      toast({
        title: "Picture saved",
        description: "It's in your Downloads folder.",
      });
    } catch (e) {
      toast({
        title: "Picture not saved",
        description: e instanceof Error ? e.message : "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setExportingId(null);
    }
  }

  // Stats
  const totalSize = mapRegions.filter((r) => r.downloaded).reduce((s, r) => s + r.bytes, 0);

  // Estimated size of a not-yet-downloaded region, before we know its real byte count.
  function estimateRegionBytes(): number {
    const tileCount = computeTileUrls(
      0,
      0,
      REGION_RADIUS_DEG,
      REGION_ZOOM_MIN,
      REGION_ZOOM_MAX,
      darkMode,
    ).length;
    return tileCount * 15_000;
  }

  const CATEGORIES = [
    ["food", "Food"],
    ["hotel", "Hotels"],
    ["sights", "Sights"],
  ] as const;

  const styleButton = !offlineModeRegion && (
    <Button
      size="sm"
      variant="outline"
      onClick={() => setMapStyle(mapStyle === "street" ? "topo" : "street")}
    >
      {mapStyle === "street" ? "Terrain" : "Streets"}
    </Button>
  );

  return (
    <div className="maps">
      <div className="maps-view" data-testid="offline-map-display">
        <div ref={mapContainerRef} className="maps-canvas" />
        {!mapReady && (
          <p className="maps-wait" role="status">
            Finding you
          </p>
        )}
        {mapReady && tilesNotice}
        {activeTab === "saved" && mapReady && <span className="maps-cross" aria-hidden="true" />}
        <div className="maps-tools">
          <Button size="sm" variant="outline" aria-pressed={follow.on} onClick={follow.toggle}>
            {follow.on ? "Stop following" : "Find me"}
          </Button>
          {styleButton}
          <Button size="sm" variant="outline" onClick={() => setDarkMode(!darkMode)}>
            {darkMode ? "Light map" : "Dark map"}
          </Button>
        </div>
      </div>

      <div className="maps-panel">
        <LiveDirections live={live} mapRef={mapInstanceRef}>
          <Button size="sm" variant="outline" onClick={follow.centre}>
            Centre on me
          </Button>
          {styleButton}
        </LiveDirections>
        <ConfirmRemove
          name={removingPin?.name}
          from="your saved pins"
          onKeep={() => setRemovingPin(null)}
          onRemove={() => removingPin && void handleDeletePin(removingPin.id)}
        />
        <PageHead title="Maps" />
        <ToolAbout tool="maps" />
        {offlineModeRegion && (
          <div className="maps-offline">
            <p>You're in your saved map of {offlineModeRegion.name}.</p>
            <Button size="sm" variant="outline" onClick={exitOfflineMap}>
              Leave it
            </Button>
          </div>
        )}
        <div className="tabline mt-4" role="group" aria-label="Maps">
          {(
            [
              ["explore", "Search"],
              ["navigation", "Directions"],
              ["saved", "Saved"],
            ] as const
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              aria-pressed={activeTab === tab}
              onClick={() => setActiveTab(tab)}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === "explore" && (
          <section className="maps-section">
            <form
              className="maps-search"
              onSubmit={(e) => {
                e.preventDefault();
                fetchPlaces(searchQuery);
              }}
            >
              <Input
                type="search"
                aria-label="Find a place"
                placeholder="Panaji, or a café in Panaji"
                maxLength={200}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <Button type="submit" disabled={placesLoading}>
                {placesLoading ? "Searching" : "Search"}
              </Button>
            </form>
            <fieldset className="maps-kinds">
              <legend className="sr-only">Show</legend>
              {CATEGORIES.map(([key, label]) => (
                <label key={key}>
                  <Checkbox
                    checked={filters[key]}
                    onCheckedChange={(c) => setFilters((f) => ({ ...f, [key]: !!c }))}
                  />
                  {label}
                </label>
              ))}
            </fieldset>

            {!placesLoading && placesSearched && placesResults.length === 0 && (
              <p className="py-4 text-muted-foreground" role="status">
                {placesError ?? `Nothing found for “${searchQuery}”.`}
              </p>
            )}
            {!placesSearched && !placesLoading && (
              <p className="text-muted-foreground">
                Find a place to see it on the map, or drop a pin in Saved to keep a spot.
              </p>
            )}
            <ul className="rows">
              {placesResults.map((p) => (
                <li
                  key={p.id}
                  className="maps-place"
                  aria-current={picked === p.id || undefined}
                  data-testid="maps-result"
                >
                  <div>
                    <h2>{p.name}</h2>
                    <p>{p.address || p.displayName}</p>
                    <div className="mt-2.5 flex flex-wrap gap-2.5">
                      <Button size="sm" variant="outline" onClick={() => viewPlaceOnMap(p)}>
                        Show
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`${saveState(p).text}: ${p.name}`}
                        aria-disabled={saveState(p).done}
                        onClick={() => void savePin(p)}
                        data-testid="maps-save-pin"
                      >
                        {saveState(p).text}
                      </Button>
                      {CAN_DOWNLOAD && (
                        <Button size="sm" variant="outline" onClick={() => addPlaceAsRegion(p)}>
                          Save area
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {activeTab === "navigation" && (
          <section className="maps-section">
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                startDirections();
              }}
            >
              <Field id="maps-to" label="Where to?">
                <PlaceBox
                  id="maps-to"
                  placeholder="Fort Aguada, or 12 Church Road"
                  near={follow.coords ?? searchBiasLocation ?? tripCoords}
                  value={navDestInput}
                  onChange={setNavDestInput}
                  onPick={pickPlace}
                />
              </Field>
              <div className="flex flex-wrap gap-2.5">
                <Button type="submit">Start directions</Button>
                <Button type="button" variant="outline" onClick={openDirections}>
                  Open in Google Maps
                </Button>
              </div>
              <p className="text-muted-foreground">
                Driving directions from where you are, on this map. Google Maps also has walking,
                transport and traffic.
              </p>
            </form>
          </section>
        )}

        {activeTab === "saved" && (
          <section className="maps-section">
            {(CAN_DOWNLOAD || mapRegions.length > 0) && <h2>Older offline maps</h2>}
            {CAN_DOWNLOAD && mapRegions.length === 0 && (
              <p className="text-muted-foreground">
                None yet. Search for a place and choose Save area.
              </p>
            )}
            {mapRegions.length > 0 && (
              <>
                <ul className="rows">
                  {mapRegions.map((r) => (
                    <li key={r.id} className="py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="maps-name">{r.name}</h3>
                          <p className="text-muted-foreground">
                            {r.downloaded
                              ? `${formatBytes(r.bytes)} on this device`
                              : CAN_DOWNLOAD
                                ? `About ${formatBytes(estimateRegionBytes())} to download`
                                : "Never downloaded"}
                          </p>
                        </div>
                        <ConfirmDeleteButton
                          onConfirm={() => deleteMap(r.id)}
                          label={`Delete map of ${r.name}`}
                          testId={`button-delete-map-${r.id}`}
                        />
                      </div>
                      {r.downloading ? (
                        <div className="mt-3" role="status">
                          <div className="meter">
                            <span style={{ width: `${r.progress}%` }} />
                          </div>
                          <p className="mt-1.5">Downloading, {Math.round(r.progress)}%</p>
                        </div>
                      ) : r.downloaded ? (
                        <div className="mt-3 flex flex-wrap gap-2.5">
                          <Button size="sm" variant="outline" onClick={() => openOfflineMap(r)}>
                            Open
                          </Button>
                          {CAN_DOWNLOAD && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={exportingId === r.id}
                              onClick={() => exportRegion(r.id)}
                            >
                              {exportingId === r.id
                                ? `Saving, ${exportProgress}%`
                                : "Save as a picture"}
                            </Button>
                          )}
                        </div>
                      ) : (
                        CAN_DOWNLOAD && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="mt-3"
                            onClick={() => downloadMap(r.id)}
                          >
                            Download
                          </Button>
                        )
                      )}
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground">
                  {formatBytes(totalSize)} on this device.{" "}
                  {CAN_DOWNLOAD
                    ? "Maps delete themselves 30 days after you download them."
                    : "These keep working without signal."}
                </p>
              </>
            )}

            <h2 className={mapRegions.length > 0 ? "mt-6" : undefined}>Pins</h2>
            <p className="text-muted-foreground">
              {pinsState === "ready" && customPins.length === 0 && "None yet. "}
              Move the map until the cross is on your spot.
            </p>
            {pinsState === "failed" && (
              <Failed what="Your saved pins" onRetry={() => setPinsTry((n) => n + 1)} />
            )}
            <Button
              className="justify-self-start"
              onClick={() => {
                const center = mapInstanceRef.current?.getCenter();
                if (!center) return;
                setPendingPinCenter({ lat: center.lat, lng: center.lng });
                setPinDialogOpen(true);
              }}
            >
              Drop a pin
            </Button>
            <ul className="rows">
              {customPins.map((pin) => (
                <li key={pin.id} className="flex items-center gap-2.5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-semibold">{pin.name}</p>
                    {pin.note && <p className="text-muted-foreground">{pin.note}</p>}
                  </div>
                  <Button size="sm" variant="outline" onClick={() => locatePin(pin)}>
                    Show
                  </Button>
                  <ConfirmDeleteButton
                    onConfirm={() => handleDeletePin(pin.id)}
                    label={`Delete pin ${pin.name}`}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        <DownloadArea place={area} />
      </div>

      <NamePromptDialog
        open={pinDialogOpen}
        title="Name this pin"
        confirmLabel="Save pin"
        onOpenChange={setPinDialogOpen}
        onConfirm={async (name) => {
          if (!pendingPinCenter) return;
          await savePin({ lat: pendingPinCenter.lat, lon: pendingPinCenter.lng, name });
        }}
      />
    </div>
  );
}
