import { useEffect, useRef, useState } from "react";
import {
  addProtocol,
  GeolocateControl,
  LngLatBounds,
  Map as MapView,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { pieceUrl, ZOOM, type SavedMap } from "@/lib/savedMaps";
import { dropPin } from "@/lib/offlineTiles";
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

/** A saved map. Reads only from the device, so it works with no signal. */
export default function SavedMapView({ map: saved }: { map: SavedMap }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"opening" | "ready" | "gone" | "failed">("opening");

  useEffect(() => {
    let view: MapView | undefined;
    let left = false;
    void (async () => {
      const style = await caches.match(pieceUrl("style"), { cacheName: saved.cache });
      if (left) return;
      // The browser clears saved files when the device runs out of room.
      if (!style) return setState("gone");
      open = saved.cache;
      const bounds = new LngLatBounds();
      saved.stops.forEach((s) => bounds.extend([s.lon, s.lat]));
      view = new MapView({
        container: box.current!,
        style: await style.json(),
        bounds,
        fitBoundsOptions: { padding: 56, maxZoom: 15 },
        minZoom: ZOOM.min,
        maxZoom: 18,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        locale: { "NavigationControl.ZoomIn": "Zoom in", "NavigationControl.ZoomOut": "Zoom out" },
      });
      view.touchZoomRotate.disableRotation();
      view.addControl(new NavigationControl({ showCompass: false }), "top-left");
      // GPS needs no signal.
      view.addControl(new GeolocateControl({ trackUserLocation: true }), "top-left");
      view.once("load", () => !left && setState("ready"));
      saved.stops.forEach((s) => {
        const pin = document.createElement("button");
        pin.type = "button";
        pin.className = saved.area ? "map-pin-area" : "map-pin";
        if (saved.area) pin.innerHTML = dropPin("place");
        else pin.textContent = String(s.day);
        const what = saved.area ? s.name : `Day ${s.day}${s.time ? `, ${s.time}` : ""}: ${s.name}`;
        pin.setAttribute("aria-label", what);
        // setText, never HTML: the names were typed by people.
        new Marker({ element: pin, anchor: saved.area ? "bottom" : "bottom-left" })
          .setLngLat([s.lon, s.lat])
          .setPopup(new Popup({ offset: 12, closeButton: false }).setText(what))
          .addTo(view!);
      });
    })().catch(() => !left && setState("failed"));
    return () => {
      left = true;
      view?.remove();
    };
  }, [saved]);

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
    <div className="saved-map" data-testid="saved-map" data-state={state}>
      <div ref={box} className="h-full w-full" />
    </div>
  );
}
