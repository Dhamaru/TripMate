import { useState, useEffect, useRef, useMemo } from "react";
import L from "leaflet";
// Without this, tiles lay out as plain images in page flow on any page that
// isn't the Offline Maps route (which used to be the only importer).
import "leaflet/dist/leaflet.css";
import { useTheme } from "@/components/layout/ThemeProvider";
import { Empty } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useMapTilesNotice } from "@/components/MapTilesNotice";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NamePromptDialog } from "@/components/ui/NamePromptDialog";
import { Slider } from "@/components/ui/slider";
import { nextAvailableTime } from "@/lib/time";
import { directionsUrl } from "@/lib/directions";
import { pinKey, stopsByDay } from "@/lib/mapStops";

// OpenTopoMap -- no API key, no signup. Third tile provider tried live: raw
// OSM 403-blocked non-browser production traffic; MapTiler's key kept
// rejecting as invalid; CARTO's anonymous endpoint turned out to require a
// signup API key too (returns 200 with a real PNG even unauthenticated, but
// the PNG itself is watermarked "API KEY REQUIRED" -- invisible from
// response headers, only caught via an actual screenshot). No separate dark
// style, so dark mode falls back to the CSS invert-hue filter on the tile
// pane, same as the original OSM fallback used. Matches
// offlineTiles.ts/OfflineMaps.tsx tileUrl(), kept in sync manually.
// Hardcoded "a" subdomain, not Leaflet's {s} round-robin -- kept in sync
// with OfflineMaps.tsx's own TILE_URL (see that file's comment): rotating
// subdomains would fragment the service worker's opportunistic tile cache
// across a/b/c for the same tile instead of reusing one cached copy.
const TILE_URL = "https://a.tile.opentopomap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  "&copy; <a href='https://www.openstreetmap.org/copyright' target='_blank'>OpenStreetMap contributors</a> &copy; <a href='https://opentopomap.org' target='_blank'>OpenTopoMap</a>";
const DARK_TILE_FILTER =
  "invert(1) hue-rotate(180deg) brightness(0.95) contrast(0.9) saturate(0.3)";

// One ink for every line and pin; the number says which stop, or which day on "All".
const ROUTE_INK = "#12100e";

const pinIcon = (label: string | number) =>
  L.divIcon({
    className: "",
    html: `<span class="map-pin">${Number(label) || "?"}</span>`,
    iconSize: [32, 36],
    iconAnchor: [16, 36],
    popupAnchor: [0, -34],
  });

// Popups are built from DOM nodes, never HTML strings: names come from
// collaborators, the model and third-party search.
function popupLine(tag: "strong" | "span", text: string) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function popupButton(label: string, onClick: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "btn btn-sm";
  el.textContent = label;
  el.onclick = onClick;
  return el;
}

interface TripMapProps {
  destination: string;
  itinerary?: any[];
  origin?: string;
  onAddActivity?: (activity: any, dayNumber: number) => Promise<void>;
  onDeleteActivity?: (dayIndex: number, activityIndex: number) => Promise<void>;
  // The reverse of focusTarget below — jump from a map pin's popup back to
  // that activity's row in the Itinerary tab.
  onViewInItinerary?: (activityId: string) => void;
  // Set (to a new object, even with the same lat/lon) whenever the
  // itinerary's "View on Map" button is clicked — flies to and opens that
  // activity's marker. A plain {lat, lon} rather than a day/activity index
  // pair since that's all the marker-grouping logic below keys off of.
  // label names a place that ISN'T necessarily an itinerary activity (e.g.
  // a Places-tab search result) — see the focus effect below for why it's
  // needed.
  focusTarget?: { lat: number; lon: number; label?: string } | null;
  // Gates live navigation (next-leg routing, off-route alerts, live ETA) —
  // only meaningful while a trip is actually being traveled, same condition
  // TripDetail.tsx's "Today"/"Next up" panel already uses.
  tripStatus?: string;
}

export function TripMap({
  destination,
  itinerary,
  origin,
  onAddActivity,
  onDeleteActivity,
  onViewInItinerary,
  focusTarget,
  tripStatus,
}: TripMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  // Keyed the same way markers are grouped below (rounded "lat,lon") so a
  // focus request can look its marker up and open its popup instead of
  // just flying the camera there with no visual confirmation of *which*
  // pin is the one being viewed.
  const markerIndexRef = useRef<Map<string, L.Marker>>(new Map());
  // Holds a marker created on the fly by the focus effect below for a
  // focusTarget that has no real itinerary marker (a Places-tab search
  // result, not yet added to the trip). Kept separate from markersLayerRef
  // so the itinerary-rebuild effect's clearLayers() doesn't wipe it, and
  // tracked so a second, different focus request removes the stale one
  // instead of leaving orphaned pins on the map.
  const adhocMarkerRef = useRef<L.Marker | null>(null);
  const searchMarkerRef = useRef<L.Marker | null>(null);
  // Camera is set once per destination and fitted once per chosen day, so a
  // refetch or theme change doesn't throw away the user's pan/zoom.
  const viewedCoordsRef = useRef("");
  const fittedRef = useRef<number | "all" | null>(null);
  const focusedRef = useRef<object | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [geocodeError, setGeocodeError] = useState(false);
  const [loading, setLoading] = useState(false);
  const { theme: mapTheme } = useTheme();
  // Popup buttons call the latest handlers (the marker effect only re-runs
  // when the map data changes, so it kept stale callbacks before).
  const onDeleteRef = useRef(onDeleteActivity);
  onDeleteRef.current = onDeleteActivity;
  const onViewRef = useRef(onViewInItinerary);
  onViewRef.current = onViewInItinerary;
  const [addSpotDialogOpen, setAddSpotDialogOpen] = useState(false);
  const [pendingAddSpot, setPendingAddSpot] = useState<{
    lat: number;
    lon: number;
    name: string;
    address: string;
    marker: L.Marker;
  } | null>(null);
  const [showHeatMap, setShowHeatMap] = useState(false);
  const [crowdReports, setCrowdReports] = useState<any[]>([]);
  const heatLayerRef = useRef<any>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const { watchTiles, notice: tilesNotice } = useMapTilesNotice();
  const pathLayerRef = useRef<L.LayerGroup | null>(null);
  const days = useMemo(() => stopsByDay(itinerary), [itinerary]);
  // One day at a time: today's on a trip under way, otherwise the first.
  const [chosen, setDay] = useState<number | "all">(() => {
    const today = new Date().toDateString();
    const i = (itinerary ?? []).findIndex(
      (d) => d.date && new Date(d.date).toDateString() === today,
    );
    return Math.max(0, i);
  });
  // A day can be removed while it's on screen.
  const day = chosen === "all" || chosen < days.length ? chosen : 0;
  const shown = day === "all" ? days.flat() : (days[day] ?? []);
  const unplaced = shown.filter((s) => s.lat === null).length;
  const { toast } = useToast();
  const [reportDensity, setReportDensity] = useState(5);

  // Same "today's day, next activity by time" logic as TripDetail.tsx's
  // "Today" overview panel — only an active trip has a meaningful "next
  // leg" to navigate toward.
  const nextActivity = useMemo(() => {
    if (tripStatus !== "active" || !Array.isArray(itinerary)) return null;
    const todayStr = new Date().toDateString();
    const todayDay = itinerary.find(
      (d: any) => d.date && new Date(d.date).toDateString() === todayStr,
    );
    if (!todayDay || !Array.isArray(todayDay.activities)) return null;
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const toMinutes = (t?: string) => {
      if (!t) return null;
      const m = /^(\d{1,2}):(\d{2})/.exec(t);
      if (!m) return null;
      return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    };
    const upcoming = todayDay.activities
      .map((a: any) => {
        const lat = Number(a.lat ?? a.latitude ?? a.coords?.lat);
        const lon = Number(a.lon ?? a.lng ?? a.longitude ?? a.coords?.lon);
        return { a, mins: toMinutes(a.time), lat, lon };
      })
      .filter(
        (x: { mins: number | null; lat: number; lon: number }) =>
          x.mins != null &&
          x.mins >= nowMinutes &&
          Number.isFinite(x.lat) &&
          Number.isFinite(x.lon),
      )
      .sort(
        (x: { mins: number | null }, y: { mins: number | null }) =>
          (x.mins as number) - (y.mins as number),
      );
    const next = upcoming[0];
    if (!next) return null;
    return { lat: next.lat, lon: next.lon, label: next.a.title || next.a.placeName || "next stop" };
  }, [itinerary, tripStatus]);

  // Load leaflet.heat after mount so window.L is already set
  useEffect(() => {
    (window as any).L = L;
    import("leaflet.heat").catch(() => {});
  }, []);

  // Reset coords when destination changes
  useEffect(() => {
    setCoords(null);
    setGeocodeError(false);
  }, [destination]);

  // Fetch destination coordinates
  useEffect(() => {
    if (!destination) {
      return;
    }

    const fetchCoords = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/v1/geocode?q=${encodeURIComponent(destination)}`);
        if (!res.ok) {
          setLoading(false);
          return;
        }
        const data = await res.json();

        if (Array.isArray(data) && data.length > 0) {
          // Filter to results whose display_name contains at least one query word (>2 chars)
          // This prevents Nominatim returning San Francisco for non-US cities
          const queryWords = destination
            .toLowerCase()
            .trim()
            .split(/\s+/)
            .filter((w) => w.length > 2);
          const nameMatched = data.filter((r: any) => {
            const dn = (r.display_name || "").toLowerCase();
            return queryWords.some((w) => dn.includes(w));
          });
          const candidates = nameMatched.length > 0 ? nameMatched : data;

          // Prefer place/boundary results (cities, countries) over streets/addresses
          const PLACE_CLASSES = ["place", "boundary", "natural", "tourism"];
          const sorted = [...candidates].sort((a, b) => {
            const aIsPlace = PLACE_CLASSES.includes(a.class) ? 1 : 0;
            const bIsPlace = PLACE_CLASSES.includes(b.class) ? 1 : 0;
            if (aIsPlace !== bIsPlace) return bIsPlace - aIsPlace;
            return (Number(b.importance) || 0) - (Number(a.importance) || 0);
          });
          const best = sorted[0];
          const lat = Number(best.lat);
          const lon = Number(best.lon);
          setCoords({ lat, lon });
        } else {
          setGeocodeError(true);
        }
      } catch (err) {
        console.error("[TripMap] Geocoding exception:", err);
      } finally {
        setLoading(false);
      }
    };

    fetchCoords();
  }, [destination]);

  // Fetch Crowd Reports
  useEffect(() => {
    const fetchCrowdData = async () => {
      try {
        const res = await fetch("/api/v1/crowd/density");
        if (res.ok) {
          const data = await res.json();
          setCrowdReports(data.reports || []);
        }
      } catch (err) {
        console.error("Failed to fetch crowd data", err);
      }
    };

    fetchCrowdData();
    const interval = setInterval(fetchCrowdData, 30000); // Refresh every 30s
    return () => clearInterval(interval);
  }, []);

  // Update Heat Map Layer
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    if (heatLayerRef.current) {
      mapInstanceRef.current.removeLayer(heatLayerRef.current);
      heatLayerRef.current = null;
    }

    if (!showHeatMap) return;

    if (!(L as any).heatLayer) {
      toast({
        title: "Heat Map Unavailable",
        description: "It's still loading. Try again in a moment.",
        variant: "destructive",
      });
      setShowHeatMap(false);
      return;
    }

    const points = crowdReports.map((r) => [r.latitude, r.longitude, r.density / 10]);
    try {
      // @ts-ignore
      heatLayerRef.current = (L as any)
        .heatLayer(points, {
          radius: 35,
          blur: 20,
          maxZoom: 17,
          gradient: { 0.4: "blue", 0.65: "lime", 1: "red" },
        })
        .addTo(mapInstanceRef.current);
    } catch (err) {
      console.error("[HeatMap] Error creating heat layer:", err);
    }
  }, [showHeatMap, crowdReports]);

  const handleReportCrowd = async () => {
    let here: GeolocationPosition;
    try {
      here = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation
          ? navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000 })
          : reject(new Error("unsupported")),
      );
    } catch {
      // The map centre is wherever the user panned, not where they are.
      toast({
        title: "We need your location",
        description: "Turn on location to report how crowded it is where you are.",
        variant: "destructive",
      });
      return;
    }

    try {
      const reportRes = await apiRequest("POST", "/api/v1/crowd/density", {
        latitude: here.coords.latitude,
        longitude: here.coords.longitude,
        density: reportDensity,
      });
      if (!reportRes.ok) throw new Error(String(reportRes.status));
      toast({
        title: "Thanks, that helps everyone",
        description: "Others nearby can see it now.",
      });
      // Refresh local data
      const res = await fetch("/api/v1/crowd/density");
      if (res.ok) {
        const data = await res.json();
        setCrowdReports(data.reports || []);
      }
    } catch (err) {
      toast({
        title: "That report didn't send",
        description: "Try again in a moment.",
        variant: "destructive",
      });
    }
  };

  // Theme change: OpenTopoMap has no separate dark style, so this is a CSS
  // filter on the tile pane, not a layer swap/reload.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const tilePane = map.getPane("tilePane");
    if (tilePane) tilePane.style.filter = mapTheme === "dark" ? DARK_TILE_FILTER : "";
  }, [mapTheme]);

  // Initialize or Update Map
  useEffect(() => {
    if (!coords || !mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      // Fix marker icons
      delete (L.Icon.Default.prototype as any)._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl:
          "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
        iconUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
        shadowUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
      });

      const map = L.map(mapContainerRef.current).setView([coords.lat, coords.lon], 12);
      viewedCoordsRef.current = `${coords.lat},${coords.lon}`;

      tileLayerRef.current = L.tileLayer(TILE_URL, {
        attribution: TILE_ATTRIBUTION,
        maxZoom: 17,
        // CORS so the service worker can cache tiles (it skips opaque ones).
        crossOrigin: true,
      });
      watchTiles(tileLayerRef.current);
      tileLayerRef.current.addTo(map);
      const tilePane = map.getPane("tilePane");
      if (tilePane) tilePane.style.filter = mapTheme === "dark" ? DARK_TILE_FILTER : "";

      // Restrict map to city bounds (approx +/- 0.1 degree)
      const southWest = L.latLng(coords.lat - 0.1, coords.lon - 0.1);
      const northEast = L.latLng(coords.lat + 0.1, coords.lon + 0.1);
      const bounds = L.latLngBounds(southWest, northEast);

      map.setMaxBounds(bounds.pad(0.5));
      map.setMinZoom(10);

      // Initialize markers and paths layers
      const markersLayer = L.layerGroup().addTo(map);
      markersLayerRef.current = markersLayer;

      const pathLayer = L.layerGroup().addTo(map);
      pathLayerRef.current = pathLayer;

      // Map Click Handler for Adding Locations - REMOVED per user request
      // map.on('click', async (e) => { ... });

      mapInstanceRef.current = map;
    } else if (viewedCoordsRef.current !== `${coords.lat},${coords.lon}`) {
      // New destination: recenter. Itinerary or theme changes land here too
      // and must not reset the user's pan/zoom.
      viewedCoordsRef.current = `${coords.lat},${coords.lon}`;
      fittedRef.current = null;
      mapInstanceRef.current.setView([coords.lat, coords.lon], 12);
      const southWest = L.latLng(coords.lat - 0.1, coords.lon - 0.1);
      const northEast = L.latLng(coords.lat + 0.1, coords.lon + 0.1);
      const bounds = L.latLngBounds(southWest, northEast);
      mapInstanceRef.current.setMaxBounds(bounds.pad(0.5));
      mapInstanceRef.current.invalidateSize();
    }

    // Handle Itinerary Markers
    if (markersLayerRef.current) {
      markersLayerRef.current.clearLayers();
      markerIndexRef.current.clear();

      if (itinerary) {
        const markersMap = new Map<string, any[]>();
        shown.forEach(({ act, lat, lon, ...stop }) => {
          if (lat === null || lon === null) return;
          const key = pinKey(lat, lon);
          markersMap.set(key, [...(markersMap.get(key) ?? []), { ...act, ...stop }]);
        });

        markersMap.forEach((activities, key) => {
          const [lat, lon] = key.split(",").map(Number);
          const popupContainer = document.createElement("div");
          activities.forEach((act) => {
            const name = act.placeName || act.title;
            const item = document.createElement("div");
            item.className = "map-stop";
            item.append(popupLine("strong", name));
            item.append(
              popupLine("span", [`Day ${act.dayIndex + 1}`, act.time].filter(Boolean).join(", ")),
            );
            if (onViewInItinerary && act.id)
              item.append(popupButton("See in plan", () => onViewRef.current?.(act.id)));
            if (onDeleteActivity)
              item.append(
                popupButton("Remove", () => {
                  if (window.confirm(`Remove "${name}" from the plan?`))
                    onDeleteRef.current?.(act.dayIndex, act.actIndex);
                }),
              );
            popupContainer.append(item);
          });

          const marker = L.marker([lat, lon], {
            icon: pinIcon(day === "all" ? activities[0].dayIndex + 1 : activities[0].order),
            title: activities[0].placeName || activities[0].title,
          })
            .addTo(markersLayerRef.current!)
            .bindPopup(popupContainer);
          markerIndexRef.current.set(key, marker);
        });
      }
      // First look at a day: show all its pins instead of a fixed city zoom that clips some.
      const everywhere = days
        .flat()
        .flatMap((s) => (s.lat === null || s.lon === null ? [] : [L.latLng(s.lat, s.lon)]));
      if (fittedRef.current !== day && markerIndexRef.current.size > 0 && mapInstanceRef.current) {
        const all = L.latLngBounds(everywhere);
        // A state-sized destination like Goa can have stops well outside the
        // default box around its centre; widen the limits so they're reachable.
        mapInstanceRef.current.setMaxBounds(
          L.latLngBounds([coords.lat - 0.2, coords.lon - 0.2], [coords.lat + 0.2, coords.lon + 0.2])
            .extend([all.getSouth() - 0.2, all.getWest() - 0.2])
            .extend([all.getNorth() + 0.2, all.getEast() + 0.2]),
        );
        const pins = [...markerIndexRef.current.values()].map((m) => m.getLatLng());
        mapInstanceRef.current.fitBounds(L.latLngBounds(pins).pad(0.2), {
          maxZoom: 15,
          animate: false,
        });
        fittedRef.current = day;
      }
    }
    // A place viewed via the ad-hoc marker above and then actually added to
    // the itinerary now has a real marker at the same key — drop the
    // stand-in so the two don't sit stacked on top of each other.
    if (adhocMarkerRef.current) {
      const latLng = adhocMarkerRef.current.getLatLng();
      const key = `${latLng.lat.toFixed(4)},${latLng.lng.toFixed(4)}`;
      if (markerIndexRef.current.has(key)) {
        adhocMarkerRef.current.remove();
        adhocMarkerRef.current = null;
      }
    }
    // Re-run when edit rights change (handlers appear/disappear).
  }, [coords, itinerary, day, !!onDeleteActivity, !!onViewInItinerary]);

  // "View on Map" from the itinerary — fly to and open that activity's
  // marker. Keyed by the same rounded lat/lon the marker-building effect
  // above uses, so this always finds a marker that was actually placed
  // (an activity that failed to geocode has no marker to focus).
  //
  // Live-caught bug: on the very first switch to the Map tab, this effect
  // fires on mount with focusTarget already set — but the Leaflet map
  // itself doesn't exist yet (it's created above, gated on `coords`
  // resolving from an async geocode fetch). mapInstanceRef.current was
  // still null, so this bailed out silently and never got a second chance
  // to run since focusTarget's reference doesn't change again on its own.
  // `coords` is real state, so including it here re-fires this effect once
  // the map (and its markers, built in the same effect as coords) is
  // actually ready.
  useEffect(() => {
    if (!focusTarget || !mapInstanceRef.current || focusedRef.current === focusTarget) return;
    const key = pinKey(Number(focusTarget.lat), Number(focusTarget.lon));

    // The stop may be on a day that isn't showing: switch, and come back here.
    if (!markerIndexRef.current.has(key)) {
      const its = days.findIndex((d) =>
        d.some((s) => s.lat !== null && s.lon !== null && pinKey(s.lat, s.lon) === key),
      );
      if (its >= 0 && its !== day) {
        fittedRef.current = its; // the camera goes to the stop, not the whole day
        setDay(its);
        return;
      }
    }
    focusedRef.current = focusTarget;

    // Drop any leftover ad-hoc marker from a PREVIOUS focus request before
    // deciding whether this one needs a new one — code-review caught a real
    // leak here: this used to run only inside the `if (!marker)` branch
    // below, so viewing a non-itinerary place (ad-hoc marker created) and
    // then viewing a real itinerary activity elsewhere (a real marker is
    // found, that branch never runs) left the first ad-hoc pin stuck on the
    // map forever with no popup actions and no way to dismiss it.
    if (adhocMarkerRef.current) {
      adhocMarkerRef.current.remove();
      adhocMarkerRef.current = null;
    }

    let marker = markerIndexRef.current.get(key);

    // Live-reported: "View on Map" from the Places tab flew the camera to
    // the right coordinates but showed no pin and no name at all. Root
    // cause — the marker-building effect above only ever creates markers
    // for activities already IN the itinerary; a searched place the user
    // hasn't added yet has no marker to find here. Create a lightweight
    // ad-hoc one so there's always something to fly to and open.
    if (!marker) {
      const adhocMarker = L.marker([focusTarget.lat, focusTarget.lon], { icon: pinIcon("?") })
        .addTo(mapInstanceRef.current)
        .bindPopup(popupLine("strong", focusTarget.label || "Selected place"));
      adhocMarkerRef.current = adhocMarker;
      marker = adhocMarker;
    }

    mapInstanceRef.current.flyTo([focusTarget.lat, focusTarget.lon], 16, {
      animate: true,
      duration: 1.2,
    });
    // Popups sometimes fail to open mid-flyTo animation — Leaflet opens
    // it relative to the map's current (not final) projection. A short
    // delay lets the flyTo settle first.
    const t = setTimeout(() => marker!.openPopup(), 400);
    return () => clearTimeout(t);
  }, [focusTarget, coords, day]);

  // The chosen day's line; "All" has pins only. Straight and dashed on purpose:
  // it shows the order of the stops, not the road. Directions open in Google Maps.
  useEffect(() => {
    const layer = pathLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (day === "all") return;
    const line = (days[day] ?? []).flatMap((s): [number, number][] =>
      s.lat === null || s.lon === null ? [] : [[s.lat, s.lon]],
    );
    if (line.length < 2) return;
    // White casing under the ink so the line reads over busy topo tiles.
    L.polyline(line, { color: "#ffffff", weight: 7, opacity: 0.9 }).addTo(layer);
    L.polyline(line, { color: ROUTE_INK, weight: 3, dashArray: "6, 8" }).addTo(layer);
  }, [day, days, coords]);

  const findPlace = async (q: string) => {
    try {
      const res = await fetch(`/api/v1/geocode?q=${encodeURIComponent(q)}`);
      if (!res.ok) throw new Error(`geocode ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) {
        toast({
          title: "We couldn't find that place",
          description: "Try adding the city name.",
          variant: "destructive",
        });
        return;
      }
      const map = mapInstanceRef.current;
      if (!map) return;
      const { display_name: displayName } = data[0];
      // Nominatim returns strings; the activity API requires numbers.
      const lat = Number(data[0].lat);
      const lon = Number(data[0].lon);
      // The first part of the address is what identifies the pin; the rest goes under it.
      const shortName = (displayName || q).split(",")[0].trim();
      const rest = (displayName || "").split(",").slice(1).join(",").trim();

      map.flyTo([lat, lon], 15, { animate: true, duration: 1.2 });

      // Built with textContent: the name comes from a third party.
      const popup = document.createElement("div");
      popup.append(popupLine("strong", shortName));
      if (rest) popup.append(popupLine("span", rest));
      searchMarkerRef.current?.remove();
      const marker = L.marker([lat, lon], { icon: pinIcon("?"), title: shortName }).addTo(map);
      if (onAddActivity) {
        popup.append(
          popupButton("Add to trip", () => {
            setPendingAddSpot({ lat, lon, name: shortName, address: displayName || q, marker });
            setAddSpotDialogOpen(true);
          }),
        );
      }
      marker.bindPopup(popup).openPopup();
      searchMarkerRef.current = marker;
    } catch (err) {
      console.error(err);
      toast({
        title: "The search didn't work",
        description: "Check your connection and try again.",
        variant: "destructive",
      });
    }
  };

  if (!destination) return null;

  if (!loading && geocodeError)
    return (
      <Empty title="No map for this one">
        We couldn't place {destination} on the map. Try a more specific city in the trip details.
      </Empty>
    );

  return (
    <section aria-label="Trip map">
      <form
        className="flex gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get("place") ?? "").trim();
          if (q) void findPlace(q);
        }}
      >
        <Input name="place" aria-label="Find a place on the map" placeholder="Find a place" />
        <Button type="submit" variant="outline">
          Find
        </Button>
      </form>

      {days.length > 1 && (
        <div
          role="group"
          aria-label="Days on the map"
          className="-m-1 mt-3 flex gap-2 overflow-x-auto p-1"
          data-testid="map-days"
        >
          {[...days.keys(), "all" as const].map((d) => (
            <button
              key={d}
              type="button"
              className="btn btn-sm shrink-0"
              aria-pressed={d === day}
              onClick={() => setDay(d)}
              data-testid={`map-day-${d === "all" ? d : d + 1}`}
            >
              {d === "all" ? "All" : `Day ${d + 1}`}
            </button>
          ))}
        </div>
      )}

      <div className="relative isolate mt-4 h-[58svh] min-h-[320px] overflow-hidden rounded border-2 border-input">
        <div ref={mapContainerRef} className="h-full w-full" />
        {!coords && (
          <p className="absolute inset-0 grid place-items-center bg-muted" role="status">
            {loading ? "Loading the map" : "We couldn't place this on the map"}
          </p>
        )}
        {coords && tilesNotice}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-sm"
          aria-pressed={showHeatMap}
          onClick={() => {
            if (!showHeatMap && crowdReports.length === 0)
              toast({ title: "No crowd reports nearby yet" });
            setShowHeatMap(!showHeatMap);
          }}
        >
          Crowds
        </button>
        {nextActivity && (
          <a
            className="btn btn-sm"
            href={directionsUrl(nextActivity)}
            target="_blank"
            rel="noreferrer"
          >
            Directions to {nextActivity.label}
          </a>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="btn btn-ghost btn-sm">
              Report a crowd
            </button>
          </PopoverTrigger>
          <PopoverContent className="z-[1100] w-72">
            <h3>How busy is it where you are?</h3>
            <Slider
              aria-label="How busy, from 1 to 10"
              value={[reportDensity]}
              onValueChange={(v) => setReportDensity(v[0])}
              max={10}
              min={1}
              step={1}
              className="py-4"
            />
            <div className="mb-4 flex justify-between text-muted-foreground">
              <span>Quiet</span>
              <span>Packed</span>
            </div>
            <Button onClick={handleReportCrowd} className="w-full" variant="secondary">
              Send report
            </Button>
          </PopoverContent>
        </Popover>
      </div>
      <p className="mt-3 text-muted-foreground" aria-live="polite" data-testid="map-note">
        {shown.length === unplaced
          ? `Nothing to show for ${day === "all" ? "this trip" : `day ${day + 1}`} yet.`
          : day === "all"
            ? "The number on each pin is the day."
            : "Pins are numbered in the order you visit them. The line shows that order, not the road."}
        {unplaced > 0 &&
          ` ${unplaced} ${unplaced === 1 ? "stop has" : "stops have"} no location, so ${unplaced === 1 ? "it isn't" : "they aren't"} on the map.`}
      </p>

      <NamePromptDialog
        open={addSpotDialogOpen}
        title={days.length > 1 ? `Add to day ${day === "all" ? 1 : day + 1}` : "Name this stop"}
        defaultValue={pendingAddSpot?.name ?? ""}
        confirmLabel="Add to trip"
        onOpenChange={(open) => {
          setAddSpotDialogOpen(open);
          if (!open) {
            pendingAddSpot?.marker.remove();
            setPendingAddSpot(null);
          }
        }}
        onConfirm={async (name) => {
          if (!pendingAddSpot || !onAddActivity) return;
          const { lat, lon, address } = pendingAddSpot;
          // It joins the day on screen, or day 1 from "All", after whatever is
          // already planned then: two pins at one time get flagged as an overlap.
          const to = day === "all" ? 0 : day;
          const dayActivities = itinerary?.[to]?.activities ?? [];
          await onAddActivity(
            {
              title: name,
              placeName: name,
              type: "sightseeing",
              time: nextAvailableTime(dayActivities),
              lat,
              lon,
              address,
              duration_minutes: 60,
            },
            to + 1,
          );
          // marker cleanup happens in onOpenChange, which NamePromptDialog
          // calls with open=false right after this resolves.
        }}
      />
    </section>
  );
}
