import { askFirst } from "@/lib/askFirst";
import { create } from "zustand";
import { isWriting, queryClient } from "@/lib/queryClient";
import { useSavedMaps } from "@/lib/savedMaps";
import { useAgentStore } from "@/store";

/**
 * New versions install themselves. A new service worker downloads in the
 * background and waits. We switch to it when the app is opened or reopened, or
 * when the person moves to another screen, never under someone's hands. Until
 * then a small bar offers it (components/UpdateBar.tsx).
 *
 * The server also puts its version on every answer, so a page that is older than
 * the server finds out from its first request, whatever the browser has cached.
 *
 * Only the app's own files are ever replaced or cleared: the sign-in, saved maps
 * and map tiles are kept elsewhere and no update touches them.
 */

/** Screens that hold work, or a route someone is following, until they leave. */
const HOLDS = /^\/app\/(planner|maps|profile\/crop)\/?$/;
/** How long after opening a reload still counts as part of opening. */
const OPENING_MS = 15_000;
const CHECK_MS = 60_000;

let touched = false;
let typedOn = "";
/** The person pressed Update, or their screen is already gone: don't ask again. */
let agreed = false;

/** Whether an update is ready, and why it can't go in yet if they asked for it. */
export const useAppUpdate = create<{ ready: boolean; note: string }>(() => ({
  ready: false,
  note: "",
}));

/** This page's version: the name of its main file, which changes with any of the code. */
export const pageVersion = () =>
  document
    .querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')
    ?.src.match(/\/assets\/([\w-]+)\.js/)?.[1] ?? "";

/** Work that outlives the screen it was started on. */
const holdsWork = () => {
  const { isChatOpen, isLoading, messages } = useAgentStore.getState();
  return (
    isChatOpen ||
    isLoading ||
    // A change Atlas is waiting to have confirmed isn't in the saved chat.
    messages.some((m) => m.pendingConfirmations?.length) ||
    Boolean(useSavedMaps.getState().busy) ||
    queryClient.isMutating() > 0 ||
    isWriting()
  );
};

/** Would a reload now cost this person anything? */
export function canReload(): boolean {
  const el = document.activeElement as HTMLElement | null;
  const typing =
    typedOn === location.pathname ||
    !!el?.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? "");
  return !(
    typing ||
    holdsWork() ||
    HOLDS.test(location.pathname) ||
    // data-hold-update: a route being followed on a trip's own map.
    document.querySelector('[role="dialog"], [role="alertdialog"], [data-hold-update]') ||
    // Screens with unsaved changes stop this event, as they do when a tab is closed.
    !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))
  );
}

/** Being opened, or out of sight. Never in the middle of being used. */
const goodMoment = () =>
  canReload() &&
  (document.visibilityState === "hidden" || (!touched && performance.now() < OPENING_MS));

/** True the first time only, for as long as this tab is open. Without storage, never. */
function once(what: string): boolean {
  try {
    const done: string[] = JSON.parse(sessionStorage.getItem("tripmate-reloads") || "[]");
    if (done.includes(what)) return false;
    sessionStorage.setItem("tripmate-reloads", JSON.stringify([...done, what].slice(-30)));
    return true;
  } catch {
    return false;
  }
}

/** Asked of the server itself: this file is never answered from a cache. */
async function serverVersion(): Promise<{ up: boolean; version: string }> {
  try {
    const res = await fetch("/sw.js", {
      method: "HEAD",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    return { up: res.ok, version: (res.ok && res.headers.get("X-App-Version")) || "" };
  } catch {
    return { up: false, version: "" };
  }
}

let reg: ServiceWorkerRegistration | undefined;
const waitFor = async (done: () => unknown, ms: number) => {
  for (const end = Date.now() + ms; !done() && Date.now() < end;)
    await new Promise((r) => setTimeout(r, 100));
  return Boolean(done());
};

/**
 * Leaves nothing of an older version to be opened again. Normally the new service
 * worker does that as it takes over. If it can't be had, the old one's copies of the
 * app's files go, and the page comes from the server.
 */
async function clearOldFiles(version: string) {
  const old = reg?.active;
  await reg?.update().catch(() => {});
  if (await waitFor(() => reg?.waiting || !reg?.installing, 10_000)) {
    if (reg?.waiting) {
      reg.waiting.postMessage("switch");
      if (await waitFor(() => reg?.active !== old, 3000)) return;
    }
  }
  // Still waiting on another window that has work open: its files stay.
  if (reg?.waiting || reg?.installing || typeof caches === "undefined") return;
  for (const name of await caches.keys()) {
    if (!name.includes("-precache-")) continue;
    const cache = await caches.open(name);
    const page = await cache.match("/index.html", { ignoreSearch: true });
    if (!page || !(await page.text()).includes(version)) await caches.delete(name);
  }
}

let reload = () => location.reload();

/**
 * A screen crashed, or one of its files is missing. Get the current version and
 * open the page again, once: if that didn't help, the person gets a button.
 * Resolves to false when it is leaving things as they are.
 */
export async function recover(asked = false): Promise<boolean> {
  if (!asked && (!import.meta.env.PROD || holdsWork())) return false;
  const { up, version } = await serverVersion();
  // With no server to load from, clearing or reloading could only make it worse.
  if (!asked && (!up || !once(`crash ${pageVersion()}`))) return false;
  agreed = true;
  if (up && version && version !== pageVersion()) await clearOldFiles(version).catch(() => {});
  reload();
  return true;
}

/**
 * For a part of a screen that loads by itself. If the app was updated and the part
 * is gone, the rest of the screen stays as it is, with whatever was typed on it,
 * and the bar offers the new version.
 */
export const part =
  <T>(load: () => Promise<T>) =>
  () =>
    load().catch(async (err) => {
      const { version } = await serverVersion();
      if (!version || !pageVersion() || version === pageVersion()) throw err;
      useAppUpdate.setState({ ready: true });
      return new Promise<T>(() => {});
    });

let updateNow = async () => reload();
/** The bar's button. */
export const pressUpdate = async () => {
  const busy = () => useSavedMaps.getState().busy || queryClient.isMutating() || isWriting();
  const wait = () => useAppUpdate.setState({ note: "Still saving. Try again in a moment." });
  if (busy()) return wait();
  const safe =
    canReload() ||
    (await askFirst({
      title: "Update TripMate now?",
      body: "The page reloads. Anything you've typed or have open on this screen will be lost.",
      yes: "Update now",
      no: "Not yet",
    }));
  if (!safe) return;
  // Something may have started saving while they were deciding.
  if (busy()) return wait();
  void updateNow();
};

export function startAppUpdates(onReload = () => location.reload()) {
  if (!import.meta.env.PROD) return;
  reload = onReload;
  const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined;

  // Another window may switch versions first: then this one only has to reload.
  let switched = false;
  // The server is newer, with no new service worker to switch to.
  let stale = "";
  let hadVersion = Boolean(sw?.controller);
  let arrivedAt = -Infinity;
  const justArrived = () => arrivedAt > performance.now() - OPENING_MS;

  const go = async () => {
    if (switched) return reload();
    if (reg?.waiting) return reg.waiting.postMessage("switch");
    if (!stale) return;
    const version = stale;
    await clearOldFiles(version).catch(() => {});
    // A new service worker turned up after all, and reloads this page itself.
    if (switched || reg?.waiting) return;
    // Time has passed: is it still a good moment?
    if ((justArrived() ? canReload() : goodMoment()) && once(`to ${version}`)) reload();
  };
  const apply = (arrived = false) => {
    if (!switched && !reg?.waiting && !stale) return;
    const safe = arrived ? canReload() : goodMoment();
    if (safe) void go();
    // Not now, or another window said no: offer it.
    setTimeout(() => useAppUpdate.setState({ ready: true }), safe ? 4000 : 0);
  };

  updateNow = async () => {
    agreed = true;
    if (switched || !reg?.waiting) {
      if (stale) await clearOldFiles(stale).catch(() => {});
      return reload();
    }
    const line = new MessageChannel();
    line.port1.onmessage = (e) => {
      if (e.data !== "busy") return;
      agreed = false;
      useAppUpdate.setState({
        note: "TripMate has work open in another tab. Finish there, then update.",
      });
    };
    reg.waiting.postMessage("switch", [line.port2]);
  };

  let checkedAt = -Infinity;
  const check = async () => {
    if (performance.now() - checkedAt < CHECK_MS) return;
    checkedAt = performance.now();
    await reg?.update().catch(() => {});
    const { version } = await serverVersion();
    const behind = version && pageVersion() && version !== pageVersion();
    stale = behind && !reg?.waiting && !reg?.installing ? version : "";
    if (version && !behind && !switched && !reg?.waiting)
      useAppUpdate.setState({ ready: false, note: "" });
    apply(justArrived());
  };

  sw?.addEventListener("controllerchange", () => {
    // The first install isn't an update.
    if (!hadVersion) return void (hadVersion = true);
    switched = true;
    if (agreed) return reload();
    apply(justArrived());
  });
  // The new version asks every open window before it takes over.
  sw?.addEventListener("message", (e) => {
    if (e.data === "can-switch") e.ports[0]?.postMessage(agreed || canReload());
  });
  // They have already said yes: the browser needn't ask as well.
  window.addEventListener("beforeunload", (e) => agreed && e.stopImmediatePropagation(), true);

  document.addEventListener("visibilitychange", () => {
    const reopened = document.visibilityState === "visible";
    if (reopened) {
      arrivedAt = performance.now();
      touched = false;
      void check();
    }
    apply(reopened);
  });
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, () => ((touched = true), (arrivedAt = -Infinity)), true);
  window.addEventListener("input", () => (typedOn = location.pathname), true);

  // Moving to another screen: what was on the last one is finished with. wouter
  // announces its own moves as pushState and replaceState.
  let screen = location.pathname;
  for (const type of ["pushState", "replaceState", "popstate"])
    window.addEventListener(type, () => {
      if (location.pathname === screen) return;
      screen = location.pathname;
      // Once the new screen has taken over, and its field has the cursor if it has one.
      setTimeout(() => {
        if (location.pathname !== screen) return;
        arrivedAt = performance.now();
        apply(true);
        void check();
      }, 150);
    });

  // Every answer from the server names its version (see queryClient.ts).
  window.addEventListener("tripmate:version", (e) => {
    const { version, failed } = (e as CustomEvent<{ version: string; failed: boolean }>).detail;
    if (!pageVersion() || version === pageVersion()) return;
    // A saved answer can carry an old version, so check() asks the server itself.
    void check().then(() => {
      // The server turned down something this older page asked for.
      if (!failed || !(stale || switched || reg?.waiting)) return;
      arrivedAt = performance.now();
      apply(true);
    });
  });

  void sw
    ?.register("/sw.js", { scope: "/", updateViaCache: "none" })
    .then((r) => {
      reg = r;
      apply();
      r.addEventListener("updatefound", () => {
        const next = r.installing;
        next?.addEventListener("statechange", () => {
          if (next.state === "installed") apply(justArrived());
        });
      });
    })
    .catch(() => {})
    // An installed app can stay open for days.
    .finally(() => setInterval(() => void check(), 30 * 60 * 1000));
}
