import type { Map as MapView } from "maplibre-gl";

/** The street style's own road colours, kept from before we first changed them. */
const theirs = new WeakMap<MapView, Record<string, any>>();

// Dark maps are the light ones inverted, so white roads came out black on ground that's
// nearly black. Drawing them dark first brings them out light. By layer name, because
// the style belongs to OpenFreeMap.
function colour(id: string) {
  if (/casing/.test(id)) return "#ddd6cc";
  if (/motorway|trunk/.test(id)) return "#2a2018";
  if (/secondary|tertiary/.test(id)) return "#5a5144";
  return "#8a8378";
}

/** Call once the map has loaded, and again when it goes dark or light. */
export function roadsFor(view: MapView, dark: boolean) {
  const kept = theirs.get(view) ?? {};
  theirs.set(view, kept);
  for (const layer of view.getStyle().layers) {
    if (layer.type !== "line" || layer["source-layer"] !== "transportation") continue;
    if (/rail/.test(layer.id)) continue;
    kept[layer.id] ??= layer.paint?.["line-color"] ?? "#fff";
    view.setPaintProperty(layer.id, "line-color", dark ? colour(layer.id) : kept[layer.id]);
  }
}
