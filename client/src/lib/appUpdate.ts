import { queryClient } from "@/lib/queryClient";
import { useSavedMaps } from "@/lib/savedMaps";
import { useAgentStore } from "@/store";

/**
 * New versions install themselves. A new service worker downloads in the
 * background and waits. We switch to it when the app is opened or reopened, never
 * under someone's hands. Only the app's own files are replaced: saved maps live in
 * caches of their own that no update touches.
 */

/** Screens that hold work, or a route someone is following, until they leave. */
const HOLDS = /^\/app\/(planner|maps|profile\/crop)\/?$/;
/** How long after opening a reload still counts as part of opening. */
const OPENING_MS = 15_000;

let touched = false;
let typedOn = "";

/** Would a reload now cost this person anything? */
export function canReload(): boolean {
  const el = document.activeElement as HTMLElement | null;
  const typing =
    typedOn === location.pathname ||
    !!el?.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? "");
  const { isChatOpen, isLoading } = useAgentStore.getState();
  return !(
    typing ||
    isChatOpen ||
    isLoading ||
    HOLDS.test(location.pathname) ||
    document.querySelector('[role="dialog"], [role="alertdialog"]') ||
    useSavedMaps.getState().busy ||
    queryClient.isMutating()
  );
}

/** Being opened, or out of sight. Never in the middle of being used. */
const goodMoment = () =>
  canReload() &&
  (document.visibilityState === "hidden" || (!touched && performance.now() < OPENING_MS));

export function startAppUpdates(reload = () => location.reload()) {
  const sw = navigator.serviceWorker;
  if (!sw || !import.meta.env.PROD) return;

  let reg: ServiceWorkerRegistration | undefined;
  // Another window may switch versions first: then this one only has to reload.
  let switched = false;
  let hadVersion = Boolean(sw.controller);
  let reopenedAt = -Infinity;
  const justReopened = () => reopenedAt > performance.now() - OPENING_MS;

  const apply = (reopened = false) => {
    if (!(reopened ? canReload() : goodMoment())) return;
    if (switched) return reload();
    reg?.waiting?.postMessage("switch");
  };

  sw.addEventListener("controllerchange", () => {
    // The first install isn't an update.
    if (!hadVersion) return void (hadVersion = true);
    switched = true;
    apply(justReopened());
  });
  // A screen this window hadn't loaded yet went away with the old version.
  window.addEventListener("vite:preloadError", (e) => {
    if (!switched) return;
    e.preventDefault();
    reload();
  });
  // The new version asks every open window before it takes over.
  sw.addEventListener("message", (e) => {
    if (e.data === "can-switch") e.ports[0]?.postMessage(canReload());
  });

  document.addEventListener("visibilitychange", () => {
    const reopened = document.visibilityState === "visible";
    if (reopened) {
      reopenedAt = performance.now();
      touched = false;
      reg?.update().catch(() => {});
    }
    apply(reopened);
  });
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, () => ((touched = true), (reopenedAt = -Infinity)), true);
  window.addEventListener("input", () => (typedOn = location.pathname), true);

  void sw
    .register("/sw.js", { scope: "/" })
    .then((r) => {
      reg = r;
      apply();
      r.addEventListener("updatefound", () => {
        const next = r.installing;
        next?.addEventListener("statechange", () => {
          if (next.state === "installed") apply(justReopened());
        });
      });
      // An installed app can stay open for days.
      setInterval(() => r.update().catch(() => {}), 30 * 60 * 1000);
    })
    .catch(() => {});
}
