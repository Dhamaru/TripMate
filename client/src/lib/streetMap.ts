// OpenFreeMap's streets, drawn by MapLibre under Leaflet's own pins and buttons.
// Loaded only when Streets are on screen: MapLibre is large, and Terrain needs none of it.
import { MaplibreGL } from "@maplibre/maplibre-gl-leaflet";
import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

setWorkerUrl(workerUrl);

export const streets = (attribution: string) =>
  new MaplibreGL({
    style: "https://tiles.openfreemap.org/styles/liberty",
    attributionControl: { customAttribution: attribution },
    renderWorldCopies: false,
  } as any);
