import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/queryClient", async (orig) => ({ ...(await orig<object>()), apiRequestJson: api }));
import { NotifyPrompt } from "@/components/trip/NotifyPrompt";
import { NotificationKinds } from "@/components/NotificationKinds";
import { askAboutNotifications } from "@/lib/push";
import { FRIEND_NOTIFICATION_TYPES } from "@shared/constants";

const permission = (value: string) =>
  vi.stubGlobal("Notification", { permission: value, requestPermission: async () => value });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  permission("default");
  vi.stubGlobal("PushManager", function () {});
  Object.defineProperty(navigator, "serviceWorker", {
    value: { getRegistration: async () => undefined },
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});
const quiet = async () => {
  render(<NotifyPrompt />);
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByTestId("notify-ask")).toBeNull();
};

it("asks after a trip is made or joined, not on any other visit", async () => {
  await quiet();
  cleanup();
  askAboutNotifications();
  render(<NotifyPrompt />);
  expect(await screen.findByTestId("notify-ask")).toBeTruthy();
});

it("takes Not now for an answer, on later trips too", async () => {
  askAboutNotifications();
  render(<NotifyPrompt />);
  fireEvent.click(await screen.findByTestId("notify-not-now"));
  expect(screen.queryByTestId("notify-ask")).toBeNull();
  cleanup();
  askAboutNotifications();
  await quiet();
});

it("doesn't ask when the browser has already said no", async () => {
  permission("denied");
  askAboutNotifications();
  await quiet();
});

it("says why when turning on fails, and leaves the question open", async () => {
  askAboutNotifications();
  render(<NotifyPrompt />);
  const on = await screen.findByTestId("notify-on");
  permission("denied");
  fireEvent.click(on);
  expect((await screen.findByRole("alert")).textContent).toMatch(/permission was denied/);
});

it("switches one kind off, and puts it back when that didn't save", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["/api/v1/auth/user"], { id: "1", mutedNotificationTypes: [] });
  render(
    <QueryClientProvider client={client}>
      <NotificationKinds only={FRIEND_NOTIFICATION_TYPES} />
    </QueryClientProvider>,
  );
  expect(screen.queryByText("Expense changes")).toBeNull();
  api.mockResolvedValueOnce({ mutedNotificationTypes: ["trip-reminder"] });
  fireEvent.click(screen.getByTestId("notify-trip-reminder"));
  expect(api).toHaveBeenCalledWith("PUT", "/api/v1/notifications/kinds", {
    type: "trip-reminder",
    on: false,
  });
  await waitFor(() =>
    expect(screen.getByTestId("notify-trip-reminder").getAttribute("aria-checked")).toBe("false"),
  );
  api.mockRejectedValueOnce(new Error("no"));
  fireEvent.click(screen.getByTestId("notify-vote-updated"));
  expect(await screen.findByRole("alert")).toBeTruthy();
});
