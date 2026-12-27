import { useEffect, useMemo, useRef, useState } from "react";
import {
  addProtocol,
  GeolocateControl,
  type GeoJSONSource,
  LngLatBounds,
  Map as MapView,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { DayButtons, DayStops, type ShownDay } from "@/components/maps/DayPins";
import { popupLine, reducedMotion } from "@/lib/mapPopup";
import { clearOfSheet, onPhone, openSheet } from "@/lib/mapSheet";
import {
  groupPins,
  isPlaced,
  openingDay,
  PIN_HEIGHT,
  pinFace,
  pinName,
  stopLine,
  zoomAlone,
  type MapStop,
  type Pin,
} from "@/lib/mapStops";
import { pieceUrl, savedDays, ZOOM, type SavedMap } from "@/lib/savedMaps";
import { dropPin } from "@/lib/offlineTiles";
import { roadsFor } from "@/lib/darkRoads";
import { useTheme } from "@/components/layout/ThemeProvider";
import "../maps.css";
import "./savedMaps.css";

setWorkerUrl(workerUrl);

/** Which cache the map on screen reads. One map is open at a time. */
let open = "";
addProtocol("saved", async ({ url, type }) => {
  const piece = decodeURIComponent(url.replace("saved://map/", "")).replace("@2x", "");
  const found = await caches.match(pieceUrl(piece), { cacheName: open });
  // A 404 is what "sparse" in the style waits for.
  if (!found && piece.startsWith("tile/"))
    throw Object.assign(new Error("Not saved"), { status: 404 });
  if (!found) return { data: new ArrayBuffer(0) };
  return { data: type === "json" ? await found.json() : await found.arrayBuffer() };
});

const TILE = 512;
const MAX_ZOOM = 18;
/** A pin stands above and to the right of its spot; the zoom buttons are top left. */
const ROOM = { top: 64, left: 72, right: 72, bottom: 40 };
const at = (s: { lat: number; lon: number }): [number, number] => [s.lon, s.lat];
const lineOf = (coordinates: [number, number][]) => ({
  type: "Feature" as const,
  properties: {},
  geometry: { type: "LineString" as const, coordinates },
});
const around = (spots: { lat: number; lon: number }[]) =>
  spots.reduce((b, s) => b.extend(at(s)), new LngLatBounds());

/** A saved map. Reads only from the device, so it works with no signal. */
export default function SavedMapView({ map: saved }: { map: SavedMap }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const viewRef = useRef<MapView | null>(null);
  const { theme } = useTheme();
  const [state, setState] = useState<"opening" | "ready" | "gone" | "failed">("opening");
  const days = useMemo(() => (saved.area ? [] : savedDays(saved)), [saved]);
  const [day, setDay] = useState<ShownDay>(() => openingDay(days));
  const placed = useMemo(
    () =>
      (day === "all" ? days.flatMap((d) => d.stops) : (days[day]?.stops ?? [])).filter(isPlaced),
    [days, day],
  );
  const pinsRef = useRef<{ pin: Pin; marker: Marker }[]>([]);
  /** The open pop-up, or the panel that stands in for it on a phone. */
  const popupRef = useRef<{ remove(): void; setLngLat?: Popup["setLngLat"] } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const everyDay = day === "all";

  const pinOf = (key: string) =>
    pinsRef.current.find(({ pin }) => pin.stops.some((s) => s.key === key));

  const openStops = (stops: MapStop[]) => {
    const view = viewRef.current;
    const pin = stops[0] && pinOf(stops[0].key);
    if (!view || !pin) return;
    const words = document.createElement("div");
    for (const s of stops) {
      const item = document.createElement("div");
      item.className = "map-stop";
      item.append(popupLine("strong", s.name), popupLine("span", stopLine(s)));
      words.append(item);
    }
    if (onPhone()) {
      const close = openSheet(words, () => {
        if (popupRef.current !== sheet) return;
        popupRef.current = null;
        setPicked([]);
      });
      const sheet = { remove: close };
      popupRef.current = sheet;
      setPicked(stops.map((s) => s.key));
      const move = clearOfSheet(view.getContainer(), view.project(pin.marker.getLngLat()));
      if (move) view.panBy([move.x, move.y], { animate: move.animate });
      return;
    }
    const popup = new Popup({ offset: [16, -PIN_HEIGHT], closeButton: false, anchor: "bottom" })
      .setLngLat(pin.marker.getLngLat())
      .setDOMContent(words);
    popup.on("close", () => {
      if (popupRef.current !== popup) return;
      popupRef.current = null;
      setPicked([]);
    });
    const old = popupRef.current;
    popupRef.current = popup;
    old?.remove();
    popup.addTo(view);
    setPicked(stops.map((s) => s.key));
  };

  const goToStop = (stop: MapStop) => {
    const view = viewRef.current;
    if (!view || !isPlaced(stop)) return;
    const now = view.getZoom();
    const zoom = zoomAlone(stop, placed, { zoom: now, max: MAX_ZOOM, tile: TILE, everyDay });
    if (zoom === now && view.getBounds().contains(at(stop))) return openStops([stop]);
    view.once("moveend", () => openStops([stop]));
    view.easeTo({ center: at(stop), zoom, animate: !reducedMotion() });
  };

  const tapPin = (pin: Pin) => {
    if (groupPins(pin.stops, { zoom: MAX_ZOOM, tile: TILE, everyDay }).length < 2)
      return openStops(pin.stops);
    viewRef.current?.fitBounds(around(pin.stops), { padding: ROOM, animate: !reducedMotion() });
  };

  const lightPins = () =>
    pinsRef.current.forEach(({ pin, marker }) =>
      marker.getElement().classList.toggle(
        "is-picked",
        pin.stops.some((s) => picked.includes(s.key)),
      ),
    );
  const drawPins = () => {
    const view = viewRef.current;
    if (!view) return;
    pinsRef.current.forEach(({ marker }) => marker.remove());
    pinsRef.current = groupPins(placed, { zoom: view.getZoom(), tile: TILE, everyDay }).map(
      (pin) => {
        const el = document.createElement("button");
        el.type = "button";
        el.className = "map-pin-button";
        el.setAttribute("aria-label", pinName(pin));
        el.append(pinFace(pin));
        el.onclick = (e) => {
          // The map closes the pop-up on any tap that reaches it.
          e.stopPropagation();
          tapPin(pin);
        };
        const marker = new Marker({ element: el, anchor: "bottom-left" })
          .setLngLat(at(pin))
          .addTo(view);
        return { pin, marker };
      },
    );
    const popup = popupRef.current;
    const open = picked[0] && pinOf(picked[0]);
    if (popup && !open) popup.remove();
    else if (popup && open) popup.setLngLat?.(open.marker.getLngLat());
    lightPins();
  };
  // The map outlives a render, so its zoom listener asks for the latest.
  const drawRef = useRef(drawPins);
  drawRef.current = drawPins;
  useEffect(lightPins, [picked]);

  useEffect(() => {
    let view: MapView | undefined;
    let left = false;
    void (async () => {
      const style = await caches.match(pieceUrl("style"), { cacheName: saved.cache });
      if (left) return;
      // The browser clears saved files when the device runs out of room.
      if (!style) return setState("gone");
      open = saved.cache;
      view = new MapView({
        container: box.current!,
        style: await style.json(),
        bounds: around(saved.stops),
        fitBoundsOptions: { padding: 56, maxZoom: 15 },
        minZoom: ZOOM.min,
        maxZoom: MAX_ZOOM,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        locale: { "NavigationControl.ZoomIn": "Zoom in", "NavigationControl.ZoomOut": "Zoom out" },
      });
      view.touchZoomRotate.disableRotation();
      view.addControl(new NavigationControl({ showCompass: false }), "top-left");
      // GPS needs no signal.
      view.addControl(new GeolocateControl({ trackUserLocation: true }), "top-left");
      if (saved.area)
        for (const s of saved.stops) {
          const pin = document.createElement("button");
          pin.type = "button";
          pin.className = "map-pin-area";
          pin.innerHTML = dropPin("place");
          pin.setAttribute("aria-label", s.name);
          // setText, never HTML: the names were typed by people.
          new Marker({ element: pin, anchor: "bottom" })
            .setLngLat(at(s))
            .setPopup(new Popup({ offset: 12, closeButton: false }).setText(s.name))
            .addTo(view);
        }
      viewRef.current = view;
      view.on("zoomend", () => drawRef.current());
      view.once("load", () => {
        if (left || !view) return;
        // Dashed and straight: the order of the stops, not the road.
        view.addSource("order", { type: "geojson", data: lineOf([]) });
        view.addLayer({
          id: "order-edge",
          type: "line",
          source: "order",
          paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 },
        });
        view.addLayer({
          id: "order",
          type: "line",
          source: "order",
          paint: { "line-color": "#12100e", "line-width": 3, "line-dasharray": [2, 2.5] },
        });
        setState("ready");
      });
    })().catch(() => !left && setState("failed"));
    return () => {
      left = true;
      popupRef.current?.remove();
      viewRef.current = null;
      view?.remove();
    };
  }, [saved]);

  useEffect(() => {
    if (state === "ready" && viewRef.current) roadsFor(viewRef.current, theme === "dark");
  }, [state, theme]);

  const showDay = () => {
    if (placed.length)
      viewRef.current?.fitBounds(around(placed), { padding: ROOM, maxZoom: 15, animate: false });
  };
  useEffect(() => {
    const view = viewRef.current;
    if (state !== "ready" || !view || saved.area) return;
    (view.getSource("order") as GeoJSONSource | undefined)?.setData(
      lineOf(everyDay || placed.length < 2 ? [] : placed.map(at)),
    );
    showDay();
    drawPins();
  }, [state, placed, everyDay, saved.area]);

  if (state === "gone")
    return (
      <p role="alert" className="py-4">
        Your browser cleared this map to make room. Update it when you have a connection.
      </p>
    );
  if (state === "failed")
    return (
      <p role="alert" className="py-4">
        This map can't be drawn on this device.
      </p>
    );
  return (
    <>
      {!saved.area && (
        <DayButtons
          days={days}
          shown={day}
          onPick={(d) => {
            popupRef.current?.remove();
            if (d === day) showDay();
            else setDay(d);
          }}
        />
      )}
      <div
        ref={frame}
        className="saved-map map-frame mt-4"
        data-testid="saved-map"
        data-state={state}
      >
        <div ref={box} className="h-full w-full" />
      </div>
      {!saved.area && (
        <DayStops
          days={days}
          shown={day}
          picked={picked}
          onPick={(stop) => {
            frame.current?.scrollIntoView?.({
              block: "nearest",
              // The panel is placed from where the map is, so it has to be there already.
              behavior: reducedMotion() || onPhone() ? "instant" : "smooth",
            });
            goToStop(stop);
          }}
        />
      )}
    </>
  );
}
