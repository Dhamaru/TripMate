import "@/hooks/useLeaveGuard"; // Hears "back" before the router does.
import { AskFirst } from "@/components/AskFirst";
import { Suspense, lazy, useEffect } from "react";
import AppRoutes from "@/components/AppRoutes";
import { UpdateBar } from "@/components/UpdateBar";
import { Opening } from "@/components/page/Opening";
import { toast } from "@/hooks/use-toast";
import { useAgentStore, useAuthStore } from "./store";
import { useLocation } from "wouter";

// Signed-in app pages only, so people opening an invite don't download the chat.
const AgentOverlayPanel = lazy(() =>
  import("./components/agent/AgentOverlayPanel").then(
    (m) => ({ default: m.AgentOverlayPanel }),
    () => ({ default: AtlasDidntLoad }),
  ),
);

/** Without this, a chat file that fails to load takes the whole page down with it. */
function AtlasDidntLoad() {
  const { isChatOpen, toggleChat } = useAgentStore();
  useEffect(() => {
    if (!isChatOpen) return;
    toggleChat();
    toast({
      title: "Atlas didn't load",
      description: "Check your connection, then reload the page.",
      variant: "destructive",
    });
  }, [isChatOpen, toggleChat]);
  return null;
}

function App() {
  const { checkSession, isAuthenticated, user } = useAuthStore();
  const [location, navigate] = useLocation();

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  // Someone tapped an alert while the app was open.
  useEffect(() => {
    const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    const onTap = (e: MessageEvent) => {
      const to = e.data?.open;
      if (typeof to !== "string" || !to.startsWith("/")) return;
      e.ports[0]?.postMessage(true);
      navigate(to);
    };
    sw?.addEventListener("message", onTap);
    return () => sw?.removeEventListener("message", onTap);
  }, [navigate]);

  // Atlas is for signed-in app pages, never room guests. The panel stays mounted
  // because it owns the Ctrl+K shortcut; its button lives in the page header.
  const showAtlas = isAuthenticated && !(user as any)?.isRoomGuest && location.startsWith("/app");

  return (
    <div id="main">
      <Opening />
      <UpdateBar />
      <AppRoutes />
      <AskFirst />
      <Suspense fallback={null}>{showAtlas && <AgentOverlayPanel />}</Suspense>
    </div>
  );
}

export default App;
