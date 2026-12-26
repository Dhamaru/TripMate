import L from "leaflet";
// Without this, tiles lay out as plain images in page flow.
import "leaflet/dist/leaflet.css";
import "@/components/maps.css";
import { DARK_TILE_FILTER, dropPin } from "@/lib/offlineTiles";
import { directionsUrl } from "@/lib/directions";

export type MapStyle = "topo" | "street";

// Both are free, with no key. "a" is fixed instead of Leaflet's rotating {s}: the
// older offline maps were saved under it, and a rotating name would miss them.
// Esri's path is {z}/{y}/{x}, the reverse of everyone else's.
const STYLES = {
  topo: {
    url: "https://a.tile.opentopomap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> &copy; <a href="https://opentopomap.org" target="_blank" rel="noreferrer">OpenTopoMap</a>',
    maxZoom: 17,
  },
  street: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    attribution:
      '&copy; <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a>, HERE, Garmin, FAO, NOAA, USGS',
    maxZoom: 19,
  },
};

/** Swaps the map's pictures for this style. Returns the new layer, for the next swap. */
export function setTiles(
  map: L.Map,
  style: MapStyle,
  watch: (layer: L.TileLayer) => void,
  old?: L.TileLayer | null,
) {
  old?.remove();
  const layer = L.tileLayer(STYLES[style].url, {
    attribution: STYLES[style].attribution,
    maxZoom: STYLES[style].maxZoom,
    noWrap: true,
    // CORS so the service worker can keep them: it skips opaque answers.
    crossOrigin: true,
    // noWrap alone still asks for tiles off the edge of the world.
    bounds: [
      [-90, -180],
      [90, 180],
    ],
  });
  watch(layer);
  return layer.addTo(map);
}

/** Neither style has a dark version, so dark is a filter over the pictures. */
export function setDark(map: L.Map, dark: boolean) {
  const pane = map.getPane("tilePane");
  if (pane) pane.style.filter = dark ? DARK_TILE_FILTER : "";
}

/** `kind` is ours, never user text: it lands in HTML. */
export const markerIcon = (kind: "place" | "pin" | "me") =>
  L.divIcon({
    className: "",
    html: kind === "me" ? '<span class="map-dot"></span>' : dropPin(kind),
    // The tip of the drop is the spot; you are the middle of the circle.
    iconSize: kind === "me" ? [24, 24] : [32, 42],
    iconAnchor: kind === "me" ? [12, 12] : [16, 40],
    popupAnchor: kind === "me" ? [0, -10] : [0, -38],
  });

// Popups are built from DOM nodes, never HTML strings: names come from
// collaborators, the model and third-party search.
export function popupLine(tag: "strong" | "span", text: string) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

export function popupButton(label: string, onClick: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "btn btn-sm";
  el.textContent = label;
  el.onclick = onClick;
  return el;
}

export function popupDirections(to: { lat: number; lon: number }) {
  const el = document.createElement("a");
  el.className = "btn btn-sm";
  el.textContent = "Directions";
  el.href = directionsUrl(to);
  el.target = "_blank";
  el.rel = "noopener noreferrer";
  return el;
}

export const reducedMotion = () =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Goes to a spot and, once there, opens its pin: mid-flight, the pop-up lands under the buttons. */
export function goTo(map: L.Map, at: L.LatLngExpression, zoom: number, marker?: L.Marker) {
  if (marker) map.once("moveend", () => marker.openPopup());
  if (reducedMotion()) map.setView(at, zoom, { animate: false });
  else map.flyTo(at, zoom, { duration: 1.1 });
}
