import L from "leaflet";
// Without this, tiles lay out as plain images in page flow.
import "leaflet/dist/leaflet.css";
import "@/components/maps.css";
import { DARK_TILE_FILTER, dropPin } from "@/lib/offlineTiles";
import { directionsUrl } from "@/lib/directions";
import { popupLine, reducedMotion } from "@/lib/mapPopup";
import { clearOfSheet, onPhone, openSheet } from "@/lib/mapSheet";

export { popupLine, reducedMotion };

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

/** On a phone, this map's pop-ups open in the panel at the bottom instead. */
export function popupsInSheet(map: L.Map) {
  let close: (() => void) | null = null;
  map.on("popupopen", ({ popup }) => {
    // Directions fill the screen, with no room for details.
    if (!onPhone() || map.getContainer().closest(".map-nav")) return;
    const words = popup.getElement()?.querySelector(".leaflet-popup-content");
    const home = words?.parentElement;
    if (!words || !home) return;
    // The very element Leaflet keeps up to date, so new words show here too.
    close = openSheet(words, () => {
      close = null;
      home.append(words);
      popup.remove();
    });
    const at = popup.getLatLng();
    const move = at && clearOfSheet(map.getContainer(), map.latLngToContainerPoint(at));
    if (move) map.panBy([move.x, move.y], { animate: move.animate });
  });
  map.on("popupclose unload", () => close?.());
}

/** Remove, on a line of its own. Asking first is up to `onClick`. */
export function popupRemove(label: string, onClick: () => void) {
  const el = document.createElement("div");
  el.className = "map-apart";
  const button = popupButton(label, onClick);
  button.classList.add("btn-ghost");
  el.append(button);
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

/** `start` begins them here on the map; without it, Google Maps is the only way. */
export function popupDirections(to: { lat: number; lon: number }, start?: () => void) {
  const google = popupGoogleMaps(to, start ? "Open in Google Maps" : "Directions");
  if (!start) return google;
  const both = document.createDocumentFragment();
  both.append(popupButton("Directions", start), google);
  return both;
}

function popupGoogleMaps(to: { lat: number; lon: number }, label: string) {
  const el = document.createElement("a");
  el.className = "btn btn-sm";
  el.textContent = label;
  el.href = directionsUrl(to);
  el.target = "_blank";
  el.rel = "noopener noreferrer";
  return el;
}

/** Goes to a spot and, once there, opens its pin: mid-flight, the pop-up lands under the buttons. */
export function goTo(
  map: L.Map,
  at: L.LatLngExpression,
  zoom: number,
  marker?: { openPopup: () => unknown },
) {
  if (marker) map.once("moveend", () => void marker.openPopup());
  if (reducedMotion()) map.setView(at, zoom, { animate: false });
  else map.flyTo(at, zoom, { duration: 1.1 });
}

export interface FoundPlace {
  lat: number;
  lon: number;
  name: string;
  address: string;
  /** A door number or street: the pin can be dragged to the right spot. */
  rough: boolean;
}

/** The pin of a place someone looked up: its name, the address under it, and what you can do. */
export function pinPlace(
  map: L.Map,
  place: FoundPlace,
  options: L.PopupOptions,
  buttons: (at: FoundPlace) => (Node | false | undefined)[],
  onMoved?: (at: FoundPlace) => void,
) {
  const at = { ...place };
  const marker = L.marker([at.lat, at.lon], {
    icon: markerIcon("place"),
    title: at.name,
    draggable: at.rough,
    autoPan: true,
  }).addTo(map);
  const popup = () => {
    const el = document.createElement("div");
    el.append(popupLine("strong", at.name));
    if (at.address) el.append(popupLine("small", at.address));
    if (at.rough) el.append(popupLine("span", "Not the right door? Drag the pin to it."));
    el.append(...buttons({ ...at }).filter((b): b is Node => !!b));
    return el;
  };
  marker.bindPopup(popup(), options);
  marker.on("dragend", () => {
    const { lat, lng } = marker.getLatLng();
    Object.assign(at, { lat, lon: lng });
    // The buttons go to where the pin is now.
    marker.setPopupContent(popup()).openPopup();
    onMoved?.({ ...at });
  });
  return marker;
}
