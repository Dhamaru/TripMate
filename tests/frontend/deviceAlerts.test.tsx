import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/queryClient", async (orig) => ({ ...(await orig<object>()), apiRequest: api }));
import { DeviceAlerts } from "@/components/DeviceAlerts";
import { shouldAskAboutNotifications, askAboutNotifications } from "@/lib/push";

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/x";
let subscribed: boolean;
const device = {
  endpoint: ENDPOINT,
  toJSON: () => ({ endpoint: ENDPOINT, keys: {} }),
  unsubscribe: async () => !(subscribed = false),
};
const pushManager = {
  getSubscription: async () => (subscribed ? device : null),
  subscribe: async () => ((subscribed = true), device),
};
const worker = { pushManager };
const agent = (ua: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
const permission = (value: string) =>
  vi.stubGlobal("Notification", { permission: value, requestPermission: async () => value });
const said = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  subscribed = true;
  api.mockReset();
  permission("granted");
  vi.stubGlobal("PushManager", function () {});
  Object.defineProperty(navigator, "serviceWorker", {
    value: { getRegistration: async () => worker, ready: Promise.resolve(worker) },
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("sends a test to this device and says it went", async () => {
  api.mockResolvedValue(said({ ok: true }));
  render(<DeviceAlerts />);
  fireEvent.click(await screen.findByTestId("alerts-test"));
  expect((await screen.findByText(/^Sent\./)).getAttribute("role")).toBe("status");
  expect(api).toHaveBeenCalledWith("POST", "/api/v1/push/test", { endpoint: ENDPOINT });
});

it("signs the device up again when the server has lost it, then sends", async () => {
  let lost = true;
  api.mockImplementation(async (_m: string, url: string) => {
    if (url.endsWith("vapid-public-key")) return said({ publicKey: "BEl62iUYgUivxIkv69yViEuiBIa" });
    if (url.endsWith("subscribe")) lost = false;
    return url.endsWith("test") && lost ? said({}, 404) : said({ ok: true });
  });
  render(<DeviceAlerts />);
  fireEvent.click(await screen.findByTestId("alerts-test"));
  expect(await screen.findByText(/^Sent\./)).toBeTruthy();
  expect(api.mock.calls.map((c) => c[1].split("/").pop())).toEqual([
    "test",
    "vapid-public-key",
    "subscribe",
    "test",
  ]);
});

it("doesn't say it was sent when it wasn't", async () => {
  api.mockResolvedValue(said({}, 500));
  render(<DeviceAlerts />);
  fireEvent.click(await screen.findByTestId("alerts-test"));
  expect((await screen.findByText(/didn't go through/)).getAttribute("role")).toBe("alert");
  expect(screen.queryByText(/^Sent\./)).toBeNull();
});

it("has no test to offer while alerts are off", async () => {
  subscribed = false;
  render(<DeviceAlerts />);
  await waitFor(() => expect(screen.getByTestId("alerts-switch")).toBeEnabled());
  expect(screen.queryByTestId("alerts-test")).toBeNull();
});

it.each([
  ["Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile", /left of the address, then Permissions/],
  ["Mozilla/5.0 (Windows NT 10.0) Chrome/140.0", /Click the icon to the left/],
  ["Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/140.0", /Clear the block/],
])("gives the steps when it's blocked: %s", async (ua, step) => {
  agent(ua);
  permission("denied");
  render(<DeviceAlerts />);
  expect(await screen.findByText(step)).toBeTruthy();
  expect(screen.queryByTestId("alerts-switch")).toBeNull();
  // Back from the settings with it allowed: the switch is there.
  permission("granted");
  fireEvent.focus(window);
  expect(await screen.findByTestId("alerts-switch")).toBeTruthy();
});

it("tells an iPhone to use the Home Screen, and a guest what that takes", async () => {
  // Safari in a tab has neither of these.
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "Notification");
  Reflect.deleteProperty(window, "PushManager");
  agent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1");
  render(<DeviceAlerts guest />);
  expect(await screen.findByText(/Add to Home Screen/)).toBeTruthy();
  expect(screen.getByText(/Save your place with an account/)).toBeTruthy();
  askAboutNotifications();
  expect(await shouldAskAboutNotifications()).toBe(true);
});
