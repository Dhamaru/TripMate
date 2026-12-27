import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { forgetTrip } from "@/lib/forgetTrip";
import { joinAfter } from "@/lib/joinAfter";
import { queryClient } from "@/lib/queryClient";
import { recallHost, rememberHost } from "@/lib/roomHost";
import { useAuthStore, useTripStore } from "@/store";

const answer = (status: number, type = "text/html") =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status, headers: { "content-type": type } })),
  );
const as = (isRoomGuest: boolean) =>
  useAuthStore.setState({
    user: { id: "u1", firstName: "Ravi", isRoomGuest } as any,
    isAuthenticated: true,
    isLoading: false,
    guestEnded: false,
  });
const open = (path: string) => {
  window.history.replaceState(null, "", path);
  render(
    <ProtectedRoute>
      <p>the page</p>
    </ProtectedRoute>,
  );
};

beforeEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

describe("a session that has ended", () => {
  it("sends a trip guest to a fresh start", async () => {
    const unsubscribe = vi.fn(async () => true);
    vi.stubGlobal("PushManager", class {});
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: async () => ({
          pushManager: { getSubscription: async () => ({ unsubscribe }) },
        }),
      },
    });
    as(true);
    useTripStore.setState({ currentTrip: { id: "t1" } as any });
    answer(401);
    open("/app/trips/t1");
    await useAuthStore.getState().checkSession();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(useTripStore.getState().currentTrip).toBeNull();
    expect(localStorage.getItem("tripmate-last-user")).toBeNull();
    await waitFor(() => expect(unsubscribe).toHaveBeenCalled());
    delete (navigator as any).serviceWorker;
  });

  it("sends someone with an account to sign in, and back afterwards", async () => {
    as(false);
    answer(401);
    open("/app/trips/t1");
    await useAuthStore.getState().checkSession();
    await waitFor(() => expect(window.location.pathname).toBe("/signin"));
    expect(window.location.search).toBe("?returnTo=%2Fapp%2Ftrips%2Ft1");
  });

  it("is noticed when another tab signs out", async () => {
    as(true);
    answer(401);
    window.dispatchEvent(new StorageEvent("storage", { key: "tripmate-last-user" }));
    await waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(false));
  });
});

describe("a trip someone is no longer on", () => {
  it("goes from everywhere it was kept, and other trips stay", async () => {
    const saved = new Set(["/api/v1/trips", "/api/v1/trips/t1", "/api/v1/trips/invite/x"]);
    saved.add("/api/v1/trips/t2");
    vi.stubGlobal("caches", {
      open: async () => ({
        keys: async () => [...saved].map((p) => ({ url: `https://x.test${p}` })),
        delete: async (r: { url: string }) => saved.delete(new URL(r.url).pathname),
      }),
    });
    rememberHost("t1", "Asha");
    queryClient.setQueryData(["trips", "t1", "collaborators"], []);
    queryClient.setQueryData(["trips", "t2", "collaborators"], []);
    await forgetTrip("t1");
    expect([...saved]).toEqual(["/api/v1/trips/t2"]);
    expect(recallHost("t1")).toBe("");
    expect(queryClient.getQueryData(["trips", "t1", "collaborators"])).toBeUndefined();
    expect(queryClient.getQueryData(["trips", "t2", "collaborators"])).toBeDefined();
  });

  it("leaves the screen as soon as our server says no, but not for the host's 404", async () => {
    useTripStore.setState({ currentTrip: { id: "t1" } as any });
    answer(404);
    await useTripStore.getState().fetchTrip("t1");
    expect(useTripStore.getState()).toMatchObject({ currentTrip: { id: "t1" }, errorStatus: null });
    answer(404, "application/json");
    await useTripStore.getState().fetchTrip("t1");
    expect(useTripStore.getState()).toMatchObject({ currentTrip: null, errorStatus: 404 });
  });
});

describe("on a fresh page load", () => {
  it("a session that has ended leaves no name behind", async () => {
    useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true });
    localStorage.setItem("tripmate-last-user", '{"id":"u1"}');
    answer(401);
    await useAuthStore.getState().checkSession();
    expect(localStorage.getItem("tripmate-last-user")).toBeNull();
  });

  it("coming back from Google lands on the invite they were joining", async () => {
    as(false);
    joinAfter("tok123");
    open("/app/home");
    await waitFor(() => expect(window.location.pathname).toBe("/join/tok123"));
    sessionStorage.clear();
  });
});
