import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import "./index.css";
import { inviteQuery, queryClient } from "./lib/queryClient";
import { logCrash } from "./lib/logger";

import { ThemeProvider } from "./components/layout/ThemeProvider";

// Service worker: auto-updates, but also surface a visible "Update" banner
// so a user on a stale cache (e.g. an installed PWA/TWA that hasn't
// reloaded) can force it without digging into system settings.
const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, reg) {
    // Installed PWA/TWA windows can sit open for days on a stale cache.
    // Poll for a new service worker every 30 min and whenever the app is
    // brought back to the foreground, so updates actually land without a
    // manual cache wipe.
    if (!reg || (reg as any).__tmPoll) return;
    (reg as any).__tmPoll = true;
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update().catch(() => {});
    });
  },
  onNeedRefresh() {
    if (document.getElementById("tm-update-banner")) return;
    const bar = document.createElement("div");
    bar.id = "tm-update-banner";
    bar.setAttribute("role", "status");
    bar.style.cssText =
      "position:fixed;left:12px;right:12px;bottom:calc(var(--toast-clear,0px) + 12px);z-index:9999;" +
      "display:flex;align-items:center;justify-content:space-between;gap:12px;max-width:26rem;" +
      "margin-left:auto;padding:8px 8px 8px 16px;border-radius:4px;" +
      "background:var(--text);color:var(--ground);font:600 1rem/1.3 var(--sans)";
    bar.innerHTML =
      "<span>A new version of TripMate is ready.</span>" +
      "<button id='tm-update-btn' class='btn btn-main btn-sm'>Update</button>";
    document.body.appendChild(bar);
    document.getElementById("tm-update-btn")?.addEventListener("click", () => {
      updateSW(true); // activates the new SW and reloads
    });
  },
});

// Manual check — call window.tripmateCheckForUpdate() (also wired to the
// Profile page button). Re-registers to pull a fresh SW if one shipped.
(window as any).tripmateCheckForUpdate = async () => {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
  } catch {}
};

// A page left open across an update asks for files that are gone. Load the new
// version instead of showing a broken page; once a minute at most, so a file
// that's really missing can't loop.
window.addEventListener("vite:preloadError", (e) => {
  try {
    const last = Number(sessionStorage.getItem("tripmate-reloaded"));
    if (!navigator.onLine || Date.now() - last < 60_000) return;
    sessionStorage.setItem("tripmate-reloaded", String(Date.now()));
  } catch {
    return;
  }
  e.preventDefault();
  location.reload();
});

window.addEventListener("error", (e) => e.error && logCrash(e.error));
window.addEventListener("unhandledrejection", (e) => {
  if (e.reason instanceof Error) logCrash(e.reason);
});

// Friends arrive from a WhatsApp link on slow phones: ask for the page and the
// invite now, not after the first render.
const invite = location.pathname.match(/^\/join\/([^/]+)\/?$/)?.[1];
if (invite) {
  void import("./pages/TripRoomJoin").catch(() => {});
  if (navigator.onLine) void queryClient.prefetchQuery(inviteQuery(decodeURIComponent(invite)));
}

const el = document.getElementById("root");
if (!el) throw new Error("Root element #root not found in index.html");
createRoot(el).render(
  <StrictMode>
    {/* Dark is the default for a first visit; a saved choice always wins. */}
    <ThemeProvider defaultTheme="dark" storageKey="tripmate-ui-theme">
      <App />
    </ThemeProvider>
  </StrictMode>,
);
