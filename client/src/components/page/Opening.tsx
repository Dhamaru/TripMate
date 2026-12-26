import { useEffect, useLayoutEffect, useState } from "react";
import { useLocation } from "wouter";
import { LogoSmall } from "@/components/TripMateLogo";
import "./opening.css";

const LANDING = "tripmate-opened-landing";
const SIGNED_IN = "tripmate-opened-app";

/** Has this moment come, and not been shown in this tab yet? Marks it shown. */
function due(path: string): boolean {
  try {
    if (/^\/sign(in|up)$/.test(path) && !sessionStorage.getItem(SIGNED_IN))
      sessionStorage.setItem(SIGNED_IN, "due"); // Kept across the trip to Google.
    const landing = path === "/" && !sessionStorage.getItem(LANDING);
    const signedIn = path.startsWith("/app") && sessionStorage.getItem(SIGNED_IN) === "due";
    if (!landing && !signedIn) return false;
    sessionStorage.setItem(landing ? LANDING : SIGNED_IN, "shown");
  } catch {
    return false; // Without storage it would play on every page.
  }
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The map unfolds and the pin lands, over a page that is already loading
 * underneath. A tap or any key ends it, and the tap still
 * lands on what is underneath; it ends by itself in 1.3 seconds.
 */
export function Opening() {
  const [path] = useLocation();
  const [playing, setPlaying] = useState(false);

  // Before the browser paints, so the page doesn't flash first.
  useLayoutEffect(() => {
    if (due(path)) setPlaying(true);
  }, [path]);

  useEffect(() => {
    if (!playing) return;
    const end = () => setPlaying(false);
    const timer = setTimeout(end, 1300);
    window.addEventListener("keydown", end);
    window.addEventListener("pointerdown", end);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", end);
      window.removeEventListener("pointerdown", end);
    };
  }, [playing]);

  if (!playing) return null;
  return (
    <div className="opening" aria-hidden="true" data-testid="opening">
      <LogoSmall />
      <span>TripMate</span>
    </div>
  );
}
