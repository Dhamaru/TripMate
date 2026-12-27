// Web push opt-in — wired into Profile.tsx. Real OS-level notifications
// (lock screen, notification center) as opposed to NotificationBell.tsx's
// in-app list, which only updates while a TripMate tab is actually open.
import { lockScreenText } from "@shared/constants";
import { apiRequest } from "./queryClient";

// The Windows app is a WebView2 wrapper (window.chrome.webview). WebView2 has
// no browser push service, so subscribing always fails there; the app shows
// native Windows notifications for live events instead (below).
export function isDesktopApp(): boolean {
  return typeof window !== "undefined" && !!(window as any).chrome?.webview;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    !isDesktopApp() &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

/** iPhone and iPad. An iPad says it's a Mac, but no Mac has a touch screen. */
const isApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Opened from its own icon, not in a browser tab. */
const isInstalled = () =>
  (navigator as { standalone?: boolean }).standalone === true ||
  !!window.matchMedia?.("(display-mode: standalone)").matches;

/** Whether this device can show alerts, and if not, what stands in the way. */
export type AlertSetup = "ready" | "blocked" | "add-to-home" | "old-iphone" | "unsupported";
export function alertSetup(): AlertSetup {
  if (!isDesktopApp() && !isPushSupported()) {
    if (!isApple()) return "unsupported";
    return isInstalled() ? "old-iphone" : "add-to-home";
  }
  return Notification.permission === "denied" ? "blocked" : "ready";
}

/** What to do about it, a step a line. */
export function alertHelp(setup: AlertSetup): string[] {
  if (setup === "add-to-home")
    return [
      "Tap your browser's Share button, then Add to Home Screen.",
      "Open TripMate from its new icon, and sign in if it asks.",
      "Turn notifications on there.",
    ];
  if (setup === "old-iphone")
    return ["Update to iOS 16.4 or newer in Settings, General, Software Update."];
  if (setup === "unsupported")
    return ["Open TripMate in Chrome, Edge, Firefox or Safari and turn them on there."];
  if (setup !== "blocked") return [];
  if (isDesktopApp())
    return [
      "Open Windows Settings, System, Notifications.",
      "Turn TripMate on in the list, then come back here.",
    ];
  if (isApple()) return ["Open Settings, Notifications, TripMate.", "Turn on Allow Notifications."];
  if (/Android/.test(navigator.userAgent))
    return isInstalled()
      ? [
          "Hold the TripMate icon and tap App info.",
          "Tap Notifications and turn them on, then come back here.",
        ]
      : [
          "Tap the icon to the left of the address, then Permissions.",
          "Allow Notifications, then reload the page.",
        ];
  return /Firefox/.test(navigator.userAgent)
    ? [
        "Click the icon to the left of the address.",
        "Clear the block on notifications, then reload the page.",
      ]
    : /Chrom/.test(navigator.userAgent)
      ? [
          "Click the icon to the left of the address.",
          "Turn Notifications on, then reload the page.",
        ]
      : ["Open Safari Settings, Websites, Notifications.", "Allow TripMate, then reload the page."];
}

const DESKTOP_KEY = "tripmate-desktop-notifications";

export function desktopNotificationsEnabled(): boolean {
  try {
    return (
      isDesktopApp() &&
      localStorage.getItem(DESKTOP_KEY) === "1" &&
      Notification.permission === "granted"
    );
  } catch {
    return false;
  }
}

export async function setDesktopNotifications(on: boolean): Promise<"ok" | "denied"> {
  if (on && (await Notification.requestPermission()) !== "granted") return "denied";
  try {
    if (on) localStorage.setItem(DESKTOP_KEY, "1");
    else localStorage.removeItem(DESKTOP_KEY);
  } catch {
    /* storage unavailable: the setting just won't persist */
  }
  return "ok";
}

// Shown only while the window isn't in front; in front, the bell already shows it.
// Like a phone's: once for a burst, from 8am to 8pm, and nothing private.
export function showDesktopNotification(
  n: {
    id: string;
    type: string;
    title: string;
    message: string;
    link?: string;
    count?: number;
    grouped?: boolean;
  },
  open: (link: string) => void,
) {
  if (!desktopNotificationsEnabled() || document.visibilityState === "visible") return;
  const hour = new Date().getHours();
  if (n.grouped || hour < 8 || hour >= 20) return;
  const note = new Notification(n.title, { body: lockScreenText(n), tag: n.id });
  note.onclick = () => {
    window.focus();
    if (n.link) open(n.link);
    note.close();
  };
}

// applicationServerKey wants a Uint8Array, the VAPID public key travels as
// a URL-safe base64 string — standard conversion, same snippet every
// web-push integration guide uses.
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  // Not `ready`: that never settles when there's no service worker.
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export type PushEnableResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not-supported"
        | "denied"
        | "prompt-dismissed"
        | "not-configured"
        | "no-service-worker"
        | "push-service"
        | "private-window"
        | "server";
      detail?: string;
    };

// Subscribing used to throw straight into Profile's generic "Couldn't update
// push notification settings" toast, hiding which step failed. Each failure
// now comes back as a reason the toast can explain.
export async function enablePushNotifications(): Promise<PushEnableResult> {
  if (!isPushSupported()) return { ok: false, reason: "not-supported" };
  if (Notification.permission === "denied") return { ok: false, reason: "denied" };

  // Some embedded browsers never settle the permission promise (the prompt
  // is auto-dismissed). Don't leave the toggle spinning forever — fall back
  // to the current permission after 10s and report a dismissed prompt
  // distinctly from an explicit browser denial.
  let permissionTimer: ReturnType<typeof setTimeout> | undefined;
  const permission = await Promise.race([
    Notification.requestPermission(),
    new Promise<NotificationPermission>((resolve) => {
      permissionTimer = setTimeout(() => resolve(Notification.permission), 10000);
    }),
  ]).finally(() => {
    if (permissionTimer) clearTimeout(permissionTimer);
  });
  if (permission === "default") return { ok: false, reason: "prompt-dismissed" };
  if (permission !== "granted") return { ok: false, reason: "denied" };

  const keyRes = await apiRequest("GET", "/api/v1/push/vapid-public-key");
  const { publicKey } = keyRes.ok ? await keyRes.json() : { publicKey: null };
  if (!publicKey) return { ok: false, reason: "not-configured" };

  // ready never settles when no service worker is registered (or it failed to
  // install), which left the toggle spinning forever.
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 15000)),
  ]);
  if (!reg) return { ok: false, reason: "no-service-worker" };

  const key = urlBase64ToUint8Array(publicKey);
  let subscription = await reg.pushManager.getSubscription();
  try {
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
    }
  } catch (e) {
    const err = e as DOMException;
    // A subscription made with an older VAPID key blocks a new one
    // (InvalidStateError) — drop it and subscribe once more.
    if (err.name === "InvalidStateError") {
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      try {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
      } catch (e2) {
        return {
          ok: false,
          reason: "push-service",
          detail: `${(e2 as Error).name}: ${(e2 as Error).message}`,
        };
      }
    } else {
      // AbortError "push service error / not available": the browser's push
      // service is unreachable or disabled (e.g. Brave by default, embedded
      // webviews, some corporate networks).
      // Chrome rejects push in incognito with "permission denied" even though
      // notification permission is granted, and deliberately offers no way
      // to detect incognito up front (crbug.com/41124656).
      const privateWindow =
        /permission denied/i.test(err.message) && Notification.permission === "granted";
      return {
        ok: false,
        reason: privateWindow ? "private-window" : "push-service",
        detail: `${err.name}: ${err.message}`,
      };
    }
  }

  const saveRes = await apiRequest("POST", "/api/v1/push/subscribe", {
    subscription: subscription!.toJSON(),
  });
  if (!saveRes.ok) return { ok: false, reason: "server", detail: `HTTP ${saveRes.status}` };
  return { ok: true };
}

export async function disablePushNotifications(): Promise<void> {
  const subscription = await getCurrentPushSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  await apiRequest("POST", "/api/v1/push/unsubscribe", { endpoint });
}

const PROBLEMS: Record<Extract<PushEnableResult, { ok: false }>["reason"], string> = {
  denied: "They're blocked for TripMate on this device.",
  "prompt-dismissed":
    "The notification prompt was dismissed. Allow notifications in your browser's site settings, then try again.",
  "not-configured": "Push notifications aren't set up on the server yet.",
  "not-supported": "This browser can't show alerts from TripMate.",
  "no-service-worker":
    "The app's background worker isn't running. Reload the page (Ctrl+Shift+R) and try again.",
  "push-service":
    'Your browser\'s push service refused the request. In Brave, enable "Use Google services for push messaging"; otherwise try Chrome, Edge or Firefox.',
  "private-window":
    "Push notifications don't work in private/incognito windows. Open TripMate in a normal window and try again.",
  server: "We couldn't save your device. Please try again in a moment.",
};

/** Whether this device gets notifications now: phone and browser push, or the Windows app's own. */
export async function notificationsOn(): Promise<boolean> {
  if (isDesktopApp()) return desktopNotificationsEnabled();
  return getCurrentPushSubscription().then(Boolean, () => false);
}

/** Asks for permission and turns them on. Returns what went wrong, in words, or null. */
export async function turnOnNotifications(): Promise<string | null> {
  if (isDesktopApp()) {
    return (await setDesktopNotifications(true)) === "ok" ? null : PROBLEMS.denied;
  }
  const result = await enablePushNotifications();
  if (result.ok) return null;
  if (result.detail) console.warn("[push] enable failed:", result.reason, result.detail);
  return PROBLEMS[result.reason];
}

/** Sends an alert to this device. Returns what went wrong, in words, or null. */
export async function sendTestNotification(): Promise<string | null> {
  if (isDesktopApp()) {
    new Notification("Notifications work", { body: "TripMate can reach you on this device." });
    return null;
  }
  const test = async () => {
    const endpoint = (await getCurrentPushSubscription())?.endpoint;
    return endpoint ? apiRequest("POST", "/api/v1/push/test", { endpoint }) : null;
  };
  let res = await test();
  if (!res || res.status === 404) {
    // This device's sign-up ran out. Sign up again and try once more.
    await (await getCurrentPushSubscription())?.unsubscribe();
    const problem = await turnOnNotifications();
    if (problem) return problem;
    res = await test();
  }
  if (res?.ok) return null;
  return res?.status === 429
    ? "That's a lot of tests. Wait a minute, then try again."
    : "It didn't go through. Try again in a moment.";
}

export async function turnOffNotifications(): Promise<null> {
  if (isDesktopApp()) await setDesktopNotifications(false);
  else await disablePushNotifications();
  return null;
}

/** Their visit is over, so there's no session to tell the server with; it drops
 * the device itself the next time a push bounces. They can be asked again later. */
export async function forgetDevice(): Promise<void> {
  if (isDesktopApp()) await setDesktopNotifications(false);
  else await (await getCurrentPushSubscription())?.unsubscribe();
}

// Asked once, after making or joining a trip. "Not now" is remembered on this
// device; Profile, or the guest room, is where to change your mind.
const ASK = "tripmate-ask-notifications";
const NOT_NOW = "tripmate-notifications-not-now";

const read = (store: () => Storage, key: string) => {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
};
const write = (store: () => Storage, key: string, value: string | null) => {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, value);
  } catch {
    /* storage unavailable: they may be asked again */
  }
};

/** Call when a trip was made or joined; the trip page then asks. */
export function askAboutNotifications() {
  write(() => sessionStorage, ASK, "1");
}

export async function shouldAskAboutNotifications(): Promise<boolean> {
  if (!read(() => sessionStorage, ASK) || read(() => localStorage, NOT_NOW)) return false;
  if (!["ready", "add-to-home"].includes(alertSetup())) return false;
  return !(await notificationsOn());
}

export function answeredAboutNotifications(notNow: boolean) {
  write(() => sessionStorage, ASK, null);
  if (notNow) write(() => localStorage, NOT_NOW, "1");
}
