import { create } from "zustand";
import type { AuthUser } from "../types/api.types";
import { ApiRequestError, apiRequestJson, queryClient } from "../lib/queryClient";
import { OFFLINE_CACHE } from "../lib/keptOffline";
import { setLogsSuppressed } from "../lib/logger";
import { forgetDevice, notificationsOn, turnOffNotifications } from "../lib/push";
import { useTripStore } from "./tripStore";

interface AuthStore {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** A trip guest's visit just ended: they left, were removed, or it expired. */
  guestEnded: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** Returns the server's message when it emailed a link instead of signing in. */
  signUp: (
    email: string,
    password: string,
    firstName: string,
    lastName: string,
  ) => Promise<string | undefined>;
  signOut: () => Promise<void>;
  checkSession: (retryCount?: number) => Promise<void>;
  guestSignIn: () => Promise<void>;
}

// Whenever the account changes, drop everything cached for the previous one
// so the next person on a shared device can't be shown their trips. The
// service worker's trips cache also serves offline, outliving the tab.
function clearUserCaches(hadUser = true) {
  if (hadUser) {
    queryClient.clear();
    useTripStore.setState({ trips: [], currentTrip: null, error: null, errorStatus: null });
  }
  if (typeof caches !== "undefined") caches.delete(OFFLINE_CACHE).catch(() => {});
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  guestEnded: false,
  signIn: async (email, password) => {
    const { user } = await apiRequestJson<{ user: AuthUser }>("POST", "/api/v1/auth/signin", {
      email,
      password,
    });
    clearUserCaches();
    set({ user, isAuthenticated: true, isLoading: false });
  },
  signUp: async (email, password, firstName, lastName) => {
    const { user, message } = await apiRequestJson<{ user?: AuthUser; message?: string }>(
      "POST",
      "/api/v1/auth/signup",
      // The page only gets here with both boxes ticked.
      { email, password, firstName, lastName, over18: true, agreed: true },
    );
    if (!user) return message;
    clearUserCaches();
    setLogsSuppressed(false);
    set({ user, isAuthenticated: true, isLoading: false });
  },
  signOut: async () => {
    try {
      // Or the next person on this device would get this person's notifications.
      if (await notificationsOn()) await turnOffNotifications().catch(() => {});
      await apiRequestJson("POST", "/api/v1/auth/signout");
    } finally {
      clearUserCaches();
      // Downloaded maps show where a trip's stops are. Loaded here: it needs this store.
      void import("../lib/savedMaps").then((m) => m.forgetSavedMaps()).catch(() => {});
      set({ user: null, isAuthenticated: false });
    }
  },
  checkSession: async (retryCount = 0) => {
    // The last confirmed sign-in opens the app, so downloaded maps stay
    // reachable. The server still checks the session on every request.
    const openAsRemembered = () => {
      const user = get().isLoading ? readRememberedUser() : null;
      if (user) set({ user, isAuthenticated: true, isLoading: false });
      return Boolean(user);
    };
    // Connected to Wi-Fi that leads nowhere, a request can hang for minutes.
    // With nobody to remember, the page opens signed out instead of waiting too.
    const slow = setTimeout(() => {
      if (!openAsRemembered() && get().isLoading) set({ isLoading: false });
    }, 4000);
    try {
      const user = await apiRequestJson<AuthUser>("GET", "/api/v1/auth/profile");
      setLogsSuppressed(Boolean((user as any)?.isRoomGuest));
      // Another tab, or Google's page, may have signed in as someone else.
      const before = get().user ?? readRememberedUser();
      if (before && before.id !== user.id) clearUserCaches();
      set({ user, isAuthenticated: true, isLoading: false, guestEnded: false });
    } catch (err) {
      const status =
        err instanceof ApiRequestError ? err.status : ((err as { status?: number }).status ?? 0);
      if (status === 401 || status === 403) {
        setLogsSuppressed(false);
        // Expired or revoked session: the next person must not see its data.
        // (A signed-out bootstrap 401 is expected; we clear to signed-out state
        // without surfacing it as an error.)
        // Nobody was signed in: memory holds only public data, such as
        // the invite this visitor is looking at.
        const before = get().user ?? readRememberedUser();
        clearUserCaches(Boolean(get().user));
        if (before?.isRoomGuest) void forgetDevice().catch(() => {});
        // On a fresh load nobody is in memory yet, so nothing changes below to
        // clear this: a later visit offline would open as whoever it was.
        forgetRememberedUser();
        set({
          user: null,
          isAuthenticated: false,
          isLoading: false,
          // Several requests can fail together; the first one knows who it was.
          guestEnded: before ? Boolean(before.isRoomGuest) : get().guestEnded,
        });
      } else if (status === 0 && openAsRemembered()) {
        // No answer at all. navigator.onLine isn't asked: it says yes on
        // Wi-Fi that leads nowhere.
        return;
      } else if (status === 0 && typeof navigator !== "undefined" && !navigator.onLine) {
        set({ isLoading: false });
      } else if ((status === 429 || status >= 500 || status === 0) && retryCount < 3) {
        // On a fresh page load there's no prior authenticated state to
        // fall back on — the store just initialized with
        // isAuthenticated: false — so a transient failure on this
        // very first check makes a validly-logged-in user look
        // logged out, with nothing to "preserve" (this is exactly
        // what happened live: a user who'd just signed up got
        // bounced back to /signin on reload because a shared-IP rate
        // limit burst hit both the initial check and its one retry).
        // Retry with backoff — a rate-limit window or transient 5xx
        // typically clears within a few seconds, not one blip.
        await new Promise((resolve) => setTimeout(resolve, 1000 * (retryCount + 1)));
        return get().checkSession(retryCount + 1);
      } else {
        // Exhausted retries on a transient failure, or a genuine
        // network error — keep isLoading false but do NOT assert
        // isAuthenticated: false here; we don't actually know. The
        // store's initial isAuthenticated stays whatever it already
        // was (false on a fresh load — unavoidable without a
        // separate "unknown" state), but we no longer overwrite an
        // already-true value on a re-check.
        set({ isLoading: false });
      }
    } finally {
      clearTimeout(slow);
    }
  },
  guestSignIn: async () => {
    clearUserCaches();
    const { user } = await apiRequestJson<{ user: AuthUser }>("POST", "/api/v1/auth/guest", {
      over18: true,
      agreed: true,
    });
    set({ user, isAuthenticated: true, isLoading: false });
  },
}));

const REMEMBERED_USER_KEY = "tripmate-last-user";

function forgetRememberedUser() {
  try {
    localStorage.removeItem(REMEMBERED_USER_KEY);
  } catch {
    /* storage unavailable: nothing was kept */
  }
}

function readRememberedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(REMEMBERED_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

// Kept only while signed in: sign-out, a 401 and account deletion all set
// user to null, which removes it.
useAuthStore.subscribe((state, prev) => {
  if (state.user === prev.user) return;
  try {
    if (state.user) localStorage.setItem(REMEMBERED_USER_KEY, JSON.stringify(state.user));
    else forgetRememberedUser();
  } catch {
    /* storage unavailable: offline cold start just won't be signed in */
  }
});

if (typeof window !== "undefined") {
  // Signed out, left or signed in on another tab, or this page came back whole
  // from the browser's memory: ask who this is now, before showing old screens.
  window.addEventListener("storage", (e) => {
    if (e.key === REMEMBERED_USER_KEY) void useAuthStore.getState().checkSession();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) void useAuthStore.getState().checkSession();
  });
  window.addEventListener("tripmate:unauthorized", () => {
    if (useAuthStore.getState().isAuthenticated) useAuthStore.getState().checkSession();
  });
}
