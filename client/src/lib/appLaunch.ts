/** The Windows app, the Android app, or TripMate added to a home screen. */
function installed(): boolean {
  return (
    "__TAURI_INTERNALS__" in window ||
    document.referrer.startsWith("android-app://") ||
    Boolean((navigator as { standalone?: boolean }).standalone) ||
    Boolean(window.matchMedia?.("(display-mode: standalone)").matches)
  );
}

/**
 * Was the landing page just loaded by opening an installed app? They all start
 * at "/", but a reload, or a tap on the logo inside the app, isn't an opening.
 */
export function openedApp(): boolean {
  const load = performance.getEntriesByType?.("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  return load?.type === "navigate" && new URL(load.name).pathname === "/" && installed();
}
