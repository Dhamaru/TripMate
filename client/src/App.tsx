import { Suspense, lazy, useEffect } from "react";
import AppRoutes from "@/components/AppRoutes";
import { Opening } from "@/components/page/Opening";
import { useAuthStore } from "./store";
import { useLocation } from "wouter";

// Signed-in app pages only, so people opening an invite don't download the chat.
const AgentOverlayPanel = lazy(() =>
  import("./components/agent/AgentOverlayPanel").then((m) => ({ default: m.AgentOverlayPanel })),
);

function App() {
  const { checkSession, isAuthenticated, user } = useAuthStore();
  const [location] = useLocation();

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  // Atlas is for signed-in app pages, never room guests. The panel stays mounted
  // because it owns the Ctrl+K shortcut; its button lives in the page header.
  const showAtlas = isAuthenticated && !(user as any)?.isRoomGuest && location.startsWith("/app");

  return (
    <div id="main">
      <Opening />
      <AppRoutes />
      <Suspense fallback={null}>{showAtlas && <AgentOverlayPanel />}</Suspense>
    </div>
  );
}

export default App;
