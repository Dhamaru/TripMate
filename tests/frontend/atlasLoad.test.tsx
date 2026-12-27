import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/components/AppRoutes", () => ({ default: () => <p>The page</p> }));
vi.mock("@/components/page/Opening", () => ({ Opening: () => null }));
vi.mock("@/components/agent/AgentOverlayPanel", () => {
  throw new Error("Unable to preload CSS");
});
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast, useToast: () => ({ toast }) }));

import App from "@/App";
import ErrorBoundary from "@/components/ErrorBoundary";
import { useAgentStore, useAuthStore } from "@/store";

afterEach(cleanup);

it("keeps the page up when the chat didn't load, and says so when Atlas is opened", async () => {
  window.history.replaceState(null, "", "/app/home");
  useAuthStore.setState({
    user: { id: "1" } as never,
    isAuthenticated: true,
    checkSession: async () => {},
  });
  render(<App />);
  await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
  expect(screen.getByText("The page")).toBeTruthy();
  expect(toast).not.toHaveBeenCalled();
  act(() => useAgentStore.getState().toggleChat());
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Atlas didn't load" })),
  );
  expect(useAgentStore.getState().isChatOpen).toBe(false);
});

it("offers to reload the app when a page won't open", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, reload });
  const Broken = () => {
    throw new TypeError("Importing a module script failed.");
  };
  render(
    <ErrorBoundary>
      <Broken />
    </ErrorBoundary>,
  );
  (await screen.findByRole("button", { name: "Reload app" })).click();
  await waitFor(() => expect(reload).toHaveBeenCalled());
  vi.unstubAllGlobals();
});
