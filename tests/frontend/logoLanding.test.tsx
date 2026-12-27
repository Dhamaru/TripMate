import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

let auth: any;
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));

/** What the browser reports about how this page was loaded. */
const loaded = (path: string, type: string, app: boolean) => {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: app && q.includes("standalone"),
    addEventListener() {},
    removeEventListener() {},
  }));
  (performance as any).getEntriesByType = () => [{ type, name: `https://x.test${path}` }];
};
const show = async () => {
  const { hook, history, navigate } = memoryLocation({ path: "/", record: true });
  const { default: Landing } = await import("@/pages/Landing");
  const page = (
    <Router hook={hook}>
      <Landing />
    </Router>
  );
  const view = render(page);
  await act(async () => {});
  return { history, navigate, page, ...view };
};

const was = performance.getEntriesByType;
beforeEach(() => {
  vi.resetModules();
  auth = { user: { id: "u1" }, isAuthenticated: true, isLoading: false };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}")),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  performance.getEntriesByType = was;
});

describe("the landing page for someone signed in", () => {
  it("stays put in a browser, with a way to their trips", async () => {
    loaded("/", "navigate", false);
    const { history } = await show();
    expect(history).toEqual(["/"]);
    expect(screen.getByTestId("link-my-trips")).toHaveAttribute("href", "/app/trips");
    expect(screen.queryByText("Sign in")).not.toBeInTheDocument();
  });

  it("has an account menu for people with an account, never for guests or visitors", async () => {
    const logout = vi.fn(async () => {});
    auth = { user: { id: "u1", firstName: "asha" }, isAuthenticated: true, logout };
    loaded("/", "navigate", false);
    await show();
    const button = await screen.findByRole("button", { name: "Your account" });
    expect(button).toHaveTextContent("A");
    fireEvent.keyDown(button, { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: "Profile" })).toHaveAttribute(
      "href",
      "/app/profile",
    );
    expect(screen.getByRole("menuitem", { name: "My trips" })).toHaveAttribute(
      "href",
      "/app/trips",
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(logout).toHaveBeenCalledOnce();
    cleanup();
    for (const who of [
      { user: { id: "g", isGuest: true }, isAuthenticated: true },
      { user: { id: "r", isRoomGuest: true }, isAuthenticated: true },
      { user: null, isAuthenticated: false },
    ]) {
      auth = who;
      await show();
      await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
      expect(screen.queryByTestId("button-account")).toBeNull();
      cleanup();
    }
  });

  it("gives way to Home when the installed app is opened, then stays for the logo", async () => {
    loaded("/", "navigate", true);
    const { history, unmount, page } = await show();
    expect(history).toEqual(["/app/home"]);
    unmount();
    history.length = 0;
    render(page);
    await act(async () => {});
    expect(history).toEqual([]);
  });

  it("stays when the app was opened on another page, or this one was reloaded", async () => {
    for (const [path, type] of [
      ["/app/home", "navigate"],
      ["/", "reload"],
    ]) {
      vi.resetModules();
      loaded(path, type, true);
      expect((await show()).history).toEqual(["/"]);
      cleanup();
    }
  });

  it("offers a trip guest their trips, and sign-up for a new plan", async () => {
    auth.user = { id: "g1", isRoomGuest: true };
    loaded("/", "navigate", false);
    await show();
    expect(screen.getByTestId("link-my-trips")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Plan a trip" })).toHaveAttribute("href", "/signup");
  });

  it("still says Sign in to everyone else", async () => {
    auth = { user: null, isAuthenticated: false, isLoading: false };
    loaded("/", "navigate", true);
    expect((await show()).history).toEqual(["/"]);
    expect(screen.queryByTestId("link-my-trips")).not.toBeInTheDocument();
    expect(screen.getByText("Sign in")).toHaveAttribute("href", "/signin");
  });
});
