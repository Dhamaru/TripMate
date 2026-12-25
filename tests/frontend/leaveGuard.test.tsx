import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { useLeaveGuard } from "@/hooks/useLeaveGuard";

afterEach(() => {
  cleanup();
  delete (window as any).navigation;
  vi.restoreAllMocks();
});

it.each([
  ["back", 1, 1],
  ["back two at once", 0, 2],
  ["forward", 3, -1],
])("staying after %s returns to this page", (_name, landed, steps) => {
  const entry = { index: 2 };
  (window as any).navigation = { currentEntry: entry };
  vi.spyOn(window, "confirm").mockReturnValue(false);
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  renderHook(() => useLeaveGuard(true, "Leave?"));
  entry.index = landed;
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(go).toHaveBeenCalledWith(steps);
});
