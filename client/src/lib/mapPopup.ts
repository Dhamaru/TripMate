// Kept apart from leafletMap.ts so the saved maps, which use MapLibre, don't load Leaflet.

// Popups are built from DOM nodes, never HTML strings: names come from
// collaborators, the model and third-party search.
export function popupLine(tag: "strong" | "span" | "small", text: string) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

export const reducedMotion = () =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
