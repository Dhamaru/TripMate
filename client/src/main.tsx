import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import "./phone.css";
import { inviteQuery, queryClient } from "./lib/queryClient";
import { logCrash } from "./lib/logger";
import { startAppUpdates } from "./lib/appUpdate";

import { ThemeProvider } from "./components/layout/ThemeProvider";

startAppUpdates();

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
