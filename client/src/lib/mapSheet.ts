// On a phone a pin's details open in a panel at the bottom of the screen, where they
// can't cover the pin. No map library in here: online and saved maps both use it.
import { reducedMotion } from "@/lib/mapPopup";

// Upright, or on its side. maps.css hides Leaflet's pop-ups on the same screens.
const PHONE = "(max-width: 767.98px), (orientation: landscape) and (max-height: 500px)";
export const onPhone = () => !!window.matchMedia?.(PHONE).matches;

let close: (() => void) | null = null;

/** One panel at a time: opening another closes this one. Returns how to close it. */
export function openSheet(content: Node, onClose: () => void) {
  close?.();
  const from = document.activeElement as HTMLElement | null;
  const el = document.createElement("section");
  el.className = "map-sheet";
  el.tabIndex = -1;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Place details");
  el.dataset.testid = "map-sheet";
  const x = document.createElement("button");
  x.type = "button";
  x.className = "map-sheet-close";
  x.textContent = "×";
  x.setAttribute("aria-label", "Close");
  el.append(content, x);

  const shut = () => {
    if (close !== shut) return;
    close = null;
    const focused = el.contains(document.activeElement);
    el.remove();
    if (focused && from?.isConnected) from.focus({ preventScroll: true });
    onClose();
  };
  close = shut;
  x.onclick = shut;
  el.onkeydown = (e) => e.key === "Escape" && shut();
  document.body.append(el);
  el.focus({ preventScroll: true });
  return shut;
}

/**
 * How far to move the map, in pixels, so a pin whose tip is at `tip` on it shows between
 * the map's buttons and the panel. Scrolls the page first if too little map is left.
 */
export function clearOfSheet(map: HTMLElement, tip: { x: number; y: number }) {
  const sheet = document.querySelector(".map-sheet")?.getBoundingClientRect();
  if (!sheet) return null;
  const room = () => {
    const box = map.getBoundingClientRect();
    // The buttons along the top, and the pin's own height. A phone on its side has
    // room for the pin only.
    const above = window.innerHeight <= 500 ? 48 : 112;
    return {
      box,
      top: Math.max(box.top, 60) + above,
      bottom: Math.min(box.bottom, sheet.top) - 12,
    };
  };
  let r = room();
  if (r.bottom < r.top) {
    map.scrollIntoView({ block: "center", behavior: "instant" });
    // Centred on the screen, the lower half is still behind the panel.
    window.scrollBy({ top: (window.innerHeight - sheet.top) / 2, behavior: "instant" });
    r = room();
  }
  const y = r.box.top + tip.y;
  const x = r.box.left + tip.x;
  const middle = (r.top + r.bottom) / 2;
  const dy = y < r.top || y > r.bottom ? y - Math.max(middle, r.bottom - 60) : 0;
  const dx =
    x < r.box.left + 24 ? x - r.box.left - 60 : x > r.box.right - 48 ? x - r.box.right + 80 : 0;
  return dx || dy ? { x: Math.round(dx), y: Math.round(dy), animate: !reducedMotion() } : null;
}
