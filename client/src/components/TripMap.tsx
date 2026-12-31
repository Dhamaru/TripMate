import { useState, useEffect, useRef, useMemo } from "react";
import L from "leaflet";
import { useTheme } from "@/components/layout/ThemeProvider";
import { Empty, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useMapTilesNotice } from "@/components/MapTilesNotice";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NamePromptDialog } from "@/components/ui/NamePromptDialog";
import { Slider } from "@/components/ui/slider";
import { ConfirmRemove } from "@/components/maps/ConfirmRemove";
import { LiveDirections } from "@/components/maps/LiveDirections";
import { PlaceBox } from "@/components/maps/PlaceBox";
import { useFollowMe } from "@/hooks/useFollowMe";
import { useLiveDirections, type Destination } from "@/hooks/useLiveDirections";
import { startsWithNumber } from "@/hooks/useNearbyPlaces";
import { useTripDestinationCoords } from "@/hooks/useTripDestinationCoords";
import { useUserLocation } from "@/hooks/useUserLocation";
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
import { nextAvailableTime, parseTimeToMinutes } from "@/lib/time";
import {
  groupPins,
  isPlaced,
  mapDays,
  openingDay,
  PIN_HEIGHT,
  pinFace,
  pinKey,
  pinName,
  stopLine,
  zoomAlone,
  type MapStop,
  type Pin,
} from "@/lib/mapStops";
import { onPhone } from "@/lib/mapSheet";
import { DayButtons, DayStops } from "@/components/maps/DayPins";

// The line joins one day's stops, so it needs no colour of its own.
const ROUTE_INK = "#12100e";
/** Moves the map so a pop-up opens beside the zoom buttons and below the others. */
const CLEAR_OF_BUTTONS: L.PopupOptions = {
  autoPanPaddingTopLeft: [62, 62],
  autoPanPaddingBottomRight: [8, 8],
  maxWidth: 220,
};

const LEAFLET_TILE = 256;
const pinIcon = (pin: Pin) =>
  L.divIcon({
    className: "",
    html: pinFace(pin),
    // The corner at the bottom left is the spot.
    iconSize: [pin.width, PIN_HEIGHT],
    iconAnchor: [0, PIN_HEIGHT],
  });

interface TripMapProps {
  destination: string;
  /** Which city a day is in, on a trip with several: where a day without pins opens. */
  cityOf?: (dayIndex: number) => string;
  itinerary?: any[];
  startDate?: string | Date;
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
  cityOf,
  itinerary,
  startDate,
  onAddActivity,
  onDeleteActivity,
  onViewInItinerary,
  focusTarget,
  tripStatus,
}: TripMapProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  /** What's drawn now: a pin can hold several stops. */
  const pinsRef = useRef<{ pin: Pin; marker: L.Marker }[]>([]);
  /** The open pop-up of a stop's pin. Other pins have their own. */
  const stopPopupRef = useRef<L.Popup | null>(null);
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
  const [crowdsFailed, setCrowdsFailed] = useState(false);
  const heatLayerRef = useRef<any>(null);
  const tileLayerRef = useRef<MapPictures | null>(null);
  const { watchTiles, notice: tilesNotice } = useMapTilesNotice();
  const [mapStyle, setMapStyle] = useState<MapStyle>("street");
  const follow = useFollowMe(mapInstanceRef);
  const live = useLiveDirections(mapInstanceRef, follow);
  // Pop-ups are built once and outlive a render.
  const liveRef = useRef(live);
  liveRef.current = live;
  const directTo = (place: Destination) => liveRef.current.start(place);
  /** The stop you're being asked about. */
  const [removing, setRemoving] = useState<MapStop | null>(null);
  const [find, setFind] = useState("");
  // Asked for only once you go to search, not for opening the map.
  const [searching, setSearching] = useState(false);
  const here = useUserLocation(searching);
  const pathLayerRef = useRef<L.LayerGroup | null>(null);
  const days = useMemo(() => mapDays(itinerary, startDate), [itinerary, startDate]);
  // One day at a time: today's on a trip under way, otherwise the first.
  const [chosen, setDay] = useState<number | "all">(() => openingDay(days));
  // A day can be removed while it's on screen.
  const day = chosen === "all" || chosen < days.length ? chosen : 0;
  const placed = useMemo(
    () =>
      (day === "all" ? days.flatMap((d) => d.stops) : (days[day]?.stops ?? [])).filter(isPlaced),
    [days, day],
  );
  /** Keys of the stops whose pin is open. */
  const [picked, setPicked] = useState<string[]>([]);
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
    const upcoming = todayDay.activities
      .map((a: any) => {
        const lat = Number(a.lat ?? a.latitude ?? a.coords?.lat);
        const lon = Number(a.lon ?? a.lng ?? a.longitude ?? a.coords?.lon);
        return { a, mins: a.time ? parseTimeToMinutes(a.time) : null, lat, lon };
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
        setCrowdsFailed(!res.ok);
        if (res.ok) {
          const data = await res.json();
          setCrowdReports(data.reports || []);
        }
      } catch (err) {
        setCrowdsFailed(true);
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

  useEffect(() => {
    if (mapInstanceRef.current) setDark(mapInstanceRef.current, mapTheme === "dark");
  }, [mapTheme]);

  // First look at a day: show all its pins instead of a fixed city zoom that clips some.
  const showPins = () => {
    if (!placed.length || !mapInstanceRef.current) return;
    mapInstanceRef.current.fitBounds(L.latLngBounds(placed.map((s) => [s.lat, s.lon])), {
      // A pin stands above and to the right of its spot, and the buttons are up here.
      paddingTopLeft: [64, 100],
      paddingBottomRight: [72, 32],
      maxZoom: 15,
      animate: false,
    });
    fittedRef.current = day;
  };

  useEffect(
    () => () => {
      mapInstanceRef.current?.remove();
      mapInstanceRef.current = null;
    },
    [],
  );

  const popupFor = (stops: MapStop[]) => {
    const all = document.createElement("div");
    for (const stop of stops) {
      const { lat, lon, id, name } = stop;
      const item = document.createElement("div");
      item.className = "map-stop";
      item.append(popupLine("strong", name), popupLine("span", stopLine(stop)));
      if (lat !== null && lon !== null)
        item.append(popupDirections({ lat, lon }, () => directTo({ lat, lon, name })));
      if (onViewInItinerary && id)
        item.append(popupButton("See in plan", () => onViewRef.current?.(id)));
      if (onDeleteActivity) item.append(popupRemove("Remove from plan", () => setRemoving(stop)));
      all.append(item);
    }
    return all;
  };

  const pinOf = (key: string) =>
    pinsRef.current.find(({ pin }) => pin.stops.some((s) => s.key === key));

  /** Opens these stops' pin and lights them up here and in the list. */
  const openStops = (stops: MapStop[]) => {
    const map = mapInstanceRef.current;
    const at = stops[0] && pinOf(stops[0].key);
    if (!map || !at) return;
    const popup = L.popup({
      ...CLEAR_OF_BUTTONS,
      offset: [16, -PIN_HEIGHT + 2],
      maxHeight: Math.max(160, map.getSize().y - 130),
    })
      .setLatLng(at.marker.getLatLng())
      .setContent(popupFor(stops));
    popup.on("remove", () => {
      if (stopPopupRef.current !== popup) return;
      stopPopupRef.current = null;
      setPicked([]);
    });
    stopPopupRef.current = popup;
    popup.openOn(map);
    setPicked(stops.map((s) => s.key));
  };

  /** Moves in until the stop has a pin to itself, if it ever does, and opens it. */
  const goToStop = (stop: MapStop, zoom?: number) => {
    const map = mapInstanceRef.current;
    if (!map || !isPlaced(stop)) return;
    const now = map.getZoom();
    const to = zoomAlone(stop, placed, {
      zoom: Math.max(now, zoom ?? now),
      max: map.getMaxZoom(),
      tile: LEAFLET_TILE,
      everyDay: day === "all",
    });
    const open = () => openStops([stop]);
    if (to === now && map.getBounds().contains([stop.lat, stop.lon])) open();
    else goTo(map, [stop.lat, stop.lon], to, { openPopup: open });
  };

  const tapPin = (pin: Pin) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const apart = groupPins(pin.stops, {
      zoom: map.getMaxZoom(),
      tile: LEAFLET_TILE,
      everyDay: day === "all",
    });
    if (apart.length < 2) return openStops(pin.stops);
    map.fitBounds(L.latLngBounds(pin.stops.map((s) => [s.lat, s.lon])), {
      paddingTopLeft: [64, 100],
      paddingBottomRight: [72, 32],
      animate: !reducedMotion(),
    });
  };

  const drawPins = () => {
    const map = mapInstanceRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    pinsRef.current = groupPins(placed, {
      zoom: map.getZoom(),
      tile: LEAFLET_TILE,
      everyDay: day === "all",
    }).map((pin) => {
      const marker = L.marker([pin.lat, pin.lon], { icon: pinIcon(pin), title: pinName(pin) })
        .addTo(layer)
        .on("click", () => tapPin(pin))
        .on("keypress", (e: any) => e.originalEvent?.key === "Enter" && tapPin(pin));
      marker.getElement()?.setAttribute("aria-label", pinName(pin));
      return { pin, marker };
    });
    // The open pop-up follows its stop into, or out of, a shared pin.
    const popup = stopPopupRef.current;
    const at = picked[0] && pinOf(picked[0]);
    if (popup && !at) popup.remove();
    else if (popup && at && !popup.getLatLng()?.equals(at.marker.getLatLng()))
      popup.setLatLng(at.marker.getLatLng());
    lightPins();
  };
  const lightPins = () =>
    pinsRef.current.forEach(({ pin, marker }) => {
      const on = pin.stops.some((s) => picked.includes(s.key));
      marker.getElement()?.classList.toggle("is-picked", on);
      marker.setZIndexOffset(on ? 1000 : 0);
    });
  // The map outlives a render, so its zoom listener asks for the latest.
  const drawRef = useRef(drawPins);
  drawRef.current = drawPins;
  useEffect(lightPins, [picked]);

  // Initialize or Update Map
  useEffect(() => {
    if (!coords || !mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const map = L.map(mapContainerRef.current).setView([coords.lat, coords.lon], 12);
      viewedCoordsRef.current = `${coords.lat},${coords.lon}`;

      tileLayerRef.current = setTiles(map, mapStyle, watchTiles);
      setDark(map, mapTheme === "dark");

      // Initialize markers and paths layers
      const markersLayer = L.layerGroup().addTo(map);
      markersLayerRef.current = markersLayer;

      const pathLayer = L.layerGroup().addTo(map);
      pathLayerRef.current = pathLayer;

      // Map Click Handler for Adding Locations - REMOVED per user request
      // map.on('click', async (e) => { ... });

      mapInstanceRef.current = map;
      popupsInSheet(map);
      // Which pins would cover each other depends on the zoom.
      map.on("zoomend", () => drawRef.current());
    } else if (viewedCoordsRef.current !== `${coords.lat},${coords.lon}`) {
      // New destination: recenter. Itinerary or theme changes land here too
      // and must not reset the user's pan/zoom.
      viewedCoordsRef.current = `${coords.lat},${coords.lon}`;
      fittedRef.current = null;
      mapInstanceRef.current.setView([coords.lat, coords.lon], 12);
      mapInstanceRef.current.invalidateSize();
    }

    if (fittedRef.current !== day) showPins();
    drawPins();
    // Its stop may have a new name or time, or be gone.
    const open = placed.filter((s) => picked.includes(s.key));
    if (open.length) stopPopupRef.current?.setContent(popupFor(open));
    else stopPopupRef.current?.remove();
    // A place viewed via the ad-hoc marker above and then actually added to
    // the itinerary now has a real marker at the same key — drop the
    // stand-in so the two don't sit stacked on top of each other.
    if (adhocMarkerRef.current) {
      const latLng = adhocMarkerRef.current.getLatLng();
      const key = pinKey(latLng.lat, latLng.lng);
      if (placed.some((s) => pinKey(s.lat, s.lon) === key)) {
        adhocMarkerRef.current.remove();
        adhocMarkerRef.current = null;
      }
    }
    // Re-run when edit rights change (handlers appear/disappear).
  }, [coords, placed, !!onDeleteActivity, !!onViewInItinerary]);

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
  // A day without pins has nothing to fit, so it opens on its own city.
  const bare = day !== "all" && !placed.length && cityOf ? cityOf(day) : "";
  const bareKey = bare && `${day} ${bare}`;
  const shownBareRef = useRef("");
  const bareAt = useTripDestinationCoords(bare || undefined);

  useEffect(() => {
    if (!focusTarget || !mapInstanceRef.current || focusedRef.current === focusTarget) return;
    const key = pinKey(Number(focusTarget.lat), Number(focusTarget.lon));

    const here = (s: MapStop) => isPlaced(s) && pinKey(s.lat, s.lon) === key;
    const stop = placed.find(here);

    // The stop may be on a day that isn't showing: switch, and come back here.
    const its = stop ? -1 : days.findIndex((d) => d.stops.some(here));
    if (its >= 0) {
      fittedRef.current = its; // the camera goes to the stop, not the whole day
      setDay(its);
      return;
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

    if (stop) return goToStop(stop, 16);
    shownBareRef.current = bareKey; // the camera goes to the place, not the day's city

    // Live-reported: "View on Map" from the Places tab flew the camera to
    // the right coordinates but showed no pin and no name at all. Root
    // cause — the marker-building effect above only ever creates markers
    // for activities already IN the itinerary; a searched place the user
    // hasn't added yet has no marker to find here. Create a lightweight
    // ad-hoc one so there's always something to fly to and open.
    const marker = L.marker([focusTarget.lat, focusTarget.lon], { icon: markerIcon("place") })
      .addTo(mapInstanceRef.current)
      .bindPopup(popupLine("strong", focusTarget.label || "Selected place"), CLEAR_OF_BUTTONS);
    adhocMarkerRef.current = marker;
    goTo(mapInstanceRef.current, [focusTarget.lat, focusTarget.lon], 16, marker);
  }, [focusTarget, coords, day]);

  // The chosen day's line; "All" has pins only. Straight and dashed on purpose:
  // it shows the order of the stops, not the road. Live directions draw a solid one.
  useEffect(() => {
    const layer = pathLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (day === "all") return;
    const line = placed.map((s): [number, number] => [s.lat, s.lon]);
    if (line.length < 2) return;
    // White casing under the ink so the line reads over busy topo tiles.
    L.polyline(line, { color: "#ffffff", weight: 7, opacity: 0.9 }).addTo(layer);
    L.polyline(line, { color: ROUTE_INK, weight: 3, dashArray: "6, 8" }).addTo(layer);
  }, [day, placed, coords]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!bareKey) shownBareRef.current = "";
    if (!map || !bareKey || shownBareRef.current === bareKey) return;
    if (bareAt) {
      map.setView([bareAt.lat, bareAt.lon], 12, { animate: false });
      shownBareRef.current = bareKey;
      fittedRef.current = null; // whichever day has pins next, this one included, is fitted
      return;
    }
    // Moved by hand while the city was being looked up: leave it there.
    const moved = () => (shownBareRef.current = bareKey);
    map.on("dragstart", moved);
    return () => void map.off("dragstart", moved);
  }, [bareAt?.lat, bareAt?.lon, bareKey, coords]);

  const showFound = (place: FoundPlace) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    searchMarkerRef.current?.remove();
    const marker = pinPlace(map, place, CLEAR_OF_BUTTONS, (at) => [
      popupDirections(at, () => directTo(at)),
      !!onAddActivity &&
        popupButton("Add to trip", () => {
          const address = [at.name, at.address].filter(Boolean).join(", ");
          setPendingAddSpot({ ...at, address, marker });
          setAddSpotDialogOpen(true);
        }),
    ]);
    searchMarkerRef.current = marker;
    goTo(map, [place.lat, place.lon], place.rough ? 17 : 15, marker);
  };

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
      const { display_name: displayName } = data[0];
      // Nominatim returns strings; the activity API requires numbers.
      const lat = Number(data[0].lat);
      const lon = Number(data[0].lon);
      // The first part of the address is what identifies the pin; the rest goes under it.
      const [name, ...rest] = (displayName || q).split(",").map((s: string) => s.trim());
      showFound({ lat, lon, name, address: rest.join(", "), rough: startsWithNumber(q) });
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

  const styleButton = (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() => {
        const next = mapStyle === "street" ? "topo" : "street";
        setMapStyle(next);
        if (mapInstanceRef.current)
          tileLayerRef.current = setTiles(
            mapInstanceRef.current,
            next,
            watchTiles,
            tileLayerRef.current,
          );
      }}
      data-testid="map-style"
    >
      {mapStyle === "street" ? "Terrain" : "Streets"}
    </button>
  );

  return (
    <section aria-label="Trip map">
      <form
        className="flex gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (find.trim()) void findPlace(find.trim());
        }}
      >
        <PlaceBox
          label="Find a place on the map"
          placeholder="Find a place"
          near={follow.coords ?? here ?? coords}
          value={find}
          onChange={setFind}
          onPick={showFound}
          onFocus={() => setSearching(true)}
        />
        <Button type="submit" variant="outline">
          Find
        </Button>
      </form>

      <DayButtons
        days={days}
        shown={day}
        // Tapping the same day again brings its pins back into view.
        onPick={(d) => {
          // Left open, it would pull the map back to its stop.
          stopPopupRef.current?.remove();
          if (d === day) showPins();
          else setDay(d);
        }}
      />

      <div
        ref={frameRef}
        className="map-frame relative isolate mt-4 h-[58svh] min-h-[320px] overflow-hidden rounded border-2 border-input"
      >
        <div ref={mapContainerRef} className="relative z-0 h-full w-full" />
        {!coords && (
          <div className="absolute inset-0 grid place-items-center bg-muted" role="status">
            {loading ? (
              <Still small label="Opening the map" />
            ) : (
              "We couldn't place this on the map"
            )}
          </div>
        )}
        {coords && tilesNotice}
        {coords && (
          <div className="maps-tools">
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={follow.on}
              onClick={follow.toggle}
              data-testid="map-find-me"
            >
              {follow.on ? "Stop following" : "Find me"}
            </button>
            {styleButton}
          </div>
        )}
      </div>

      <LiveDirections live={live} mapRef={mapInstanceRef}>
        <button type="button" className="btn btn-sm" onClick={follow.centre}>
          Centre on me
        </button>
        {styleButton}
      </LiveDirections>
      <ConfirmRemove
        name={removing?.name}
        from={`day ${(removing?.dayIndex ?? 0) + 1} of the plan`}
        onKeep={() => setRemoving(null)}
        onRemove={() => {
          if (removing) onDeleteRef.current?.(removing.dayIndex, removing.actIndex);
          stopPopupRef.current?.remove();
        }}
      />

      <DayStops
        days={days}
        shown={day}
        picked={picked}
        onPick={(stop) => {
          frameRef.current?.scrollIntoView?.({
            block: "nearest",
            // The panel is placed from where the map is, so it has to be there already.
            behavior: reducedMotion() || onPhone() ? "instant" : "smooth",
          });
          goToStop(stop);
        }}
      />

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-sm"
          aria-pressed={showHeatMap}
          onClick={() => {
            if (!showHeatMap && crowdReports.length === 0)
              toast(
                crowdsFailed
                  ? {
                      title: "Crowd reports didn't load",
                      description: "We keep trying every 30 seconds.",
                      variant: "destructive",
                    }
                  : { title: "No crowd reports nearby yet" },
              );
            setShowHeatMap(!showHeatMap);
          }}
        >
          Crowds
        </button>
        {nextActivity && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => directTo({ ...nextActivity, name: nextActivity.label })}
            data-testid="map-next-stop"
          >
            Directions to {nextActivity.label}
          </button>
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
