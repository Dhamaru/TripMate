import type { Map as MapView } from "maplibre-gl";

/** The street style's own road colours, kept from before we first changed them. */
const theirs = new WeakMap<MapView, Record<string, any>>();

// Dark maps are the light ones inverted, so white roads came out black on ground that's
// nearly black. Drawing them darker than the ground brings them out lighter, but only to a
// grey: bright roads drowned the pins. By layer name, because the style belongs to
// OpenFreeMap.
function colour(id: string) {
  if (/casing/.test(id)) return "#ddd6cc";
  if (/motorway|trunk/.test(id)) return "#9b9489";
  if (/secondary|tertiary/.test(id)) return "#aaa398";
  return "#b8b1a7";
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
