import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { AskFirst } from "@/components/AskFirst";
import { useLeaveGuard } from "@/hooks/useLeaveGuard";
import { askFirst } from "@/lib/askFirst";

const LEAVE = {
  title: "Leave your Goa draft?",
  body: "It will be lost.",
  yes: "Leave",
  no: "Stay",
};
beforeEach(() => {
  history.replaceState(null, "", "/app/planner");
  render(<AskFirst />);
});
afterEach(() => {
  cleanup();
  delete (window as any).navigation;
  vi.restoreAllMocks();
});
const press = async (which: "yes" | "no") => {
  fireEvent.click(await screen.findByTestId(`ask-first-${which}`));
  await act(async () => {});
};

it.each([
  ["back", 1, 1],
  ["back two at once", 0, 2],
  ["forward", 3, -1],
])("%s returns to this page, and goes only once they agree", async (_name, landed, steps) => {
  const entry = { index: 2 };
  (window as any).navigation = { currentEntry: entry };
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  renderHook(() => useLeaveGuard(true, LEAVE));
  entry.index = landed;
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  expect(go.mock.calls).toEqual([[steps]]);
  // The browser is back here, and the question is up.
  entry.index = 2;
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  await press("no");
  expect(go).toHaveBeenCalledTimes(1);
  entry.index = landed;
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  entry.index = 2;
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  await press("yes");
  expect(go).toHaveBeenLastCalledWith(-steps);
});

it("hears back before a router that was listening before the page opened", () => {
  const router = vi.fn();
  window.addEventListener("popstate", router);
  vi.spyOn(history, "go").mockImplementation(() => {});
  renderHook(() => useLeaveGuard(true, LEAVE));
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  window.removeEventListener("popstate", router);
  expect(router).not.toHaveBeenCalled();
});

it("holds a link until they answer", async () => {
  renderHook(() => useLeaveGuard(true, LEAVE));
  act(() => history.pushState(null, "", "/app/home"));
  expect(location.pathname).toBe("/app/planner");
  expect(await screen.findByText("Leave your Goa draft?")).toBeTruthy();
  await press("no");
  expect(location.pathname).toBe("/app/planner");
  act(() => history.pushState(null, "", "/app/home"));
  await press("yes");
  expect(location.pathname).toBe("/app/home");
});

it("still asks the browser to stop a closing tab", () => {
  renderHook(() => useLeaveGuard(true, LEAVE));
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(true);
});

it("answers no to a second question, and to Escape", async () => {
  let first: Promise<boolean>;
  act(() => void (first = askFirst(LEAVE)));
  expect(await askFirst(LEAVE)).toBe(false);
  fireEvent.keyDown(await screen.findByTestId("ask-first"), { key: "Escape" });
  expect(await first!).toBe(false);
});
