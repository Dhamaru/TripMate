import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { inviteQuery, queryClient } from "./lib/queryClient";
import { logCrash } from "./lib/logger";
import { startAppUpdates } from "./lib/appUpdate";

import { ThemeProvider } from "./components/layout/ThemeProvider";

startAppUpdates();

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
