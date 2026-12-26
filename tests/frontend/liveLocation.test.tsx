import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/lib/queryClient", async (orig) => ({
  ...(await orig<object>()),
  apiRequest: async () => Response.json([]),
}));
vi.mock("@/components/maps/EmergencyMap", () => ({ default: () => null }));
import { EmergencyServices } from "@/components/EmergencyServices";
import { OfflineMaps } from "@/components/OfflineMaps";

/** A GPS the test moves by hand. */
let say: { ok: (p: unknown) => void; no: (e: unknown) => void };
const gps = { watchPosition: vi.fn(), clearWatch: vi.fn(), getCurrentPosition: vi.fn() };
const at = (latitude: number, longitude: number) => ({
  coords: { latitude, longitude, accuracy: 8, speed: null },
});

beforeEach(() => {
  vi.clearAllMocks();
  gps.watchPosition.mockImplementation((ok, no) => ((say = { ok, no }), 7));
  Object.defineProperty(navigator, "geolocation", { value: gps, configurable: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json([])),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (ui: JSX.Element) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const dots = (c: Element) => c.querySelectorAll('.leaflet-marker-icon[title="You are here"]');

it("follows you with one dot, and lets go of the GPS when turned off or left", async () => {
  const { container, unmount } = show(<OfflineMaps />);
  expect(gps.watchPosition).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Find me" }));
  act(() => say.ok(at(15.5, 73.8)));
  act(() => say.ok(at(15.6, 73.9)));
  expect(dots(container)).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Stop following" }));
  expect(gps.clearWatch).toHaveBeenCalledWith(7);
  expect(dots(container)).toHaveLength(0);

  fireEvent.click(screen.getByRole("button", { name: "Find me" }));
  unmount();
  expect(gps.clearWatch).toHaveBeenCalledTimes(2);
});

it("turns itself off when you say no, but waits out a short gap in the signal", async () => {
  show(<OfflineMaps />);
  fireEvent.click(screen.getByRole("button", { name: "Find me" }));
  vi.useFakeTimers();
  act(() => say.no({ code: 2 }));
  act(() => void vi.advanceTimersByTime(1000));
  act(() => say.ok(at(15.5, 73.8)));
  act(() => void vi.advanceTimersByTime(10_000));
  expect(toast).not.toHaveBeenCalled();

  act(() => say.no({ code: 2 }));
  act(() => void vi.advanceTimersByTime(5000));
  expect(toast.mock.calls[0][0].description).toMatch(/no location signal/);
  expect(screen.getByRole("button", { name: "Stop following" })).toBeInTheDocument();

  act(() => say.no({ code: 1 }));
  act(() => void vi.advanceTimersByTime(1));
  expect(toast.mock.calls[1][0].description).toMatch(/blocked/);
  expect(screen.getByRole("button", { name: "Find me" })).toBeInTheDocument();
});

it("shares where you are now, not the place last searched for", async () => {
  gps.getCurrentPosition.mockImplementation((ok) => ok(at(12.9716, 77.5946)));
  const share = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  show(<EmergencyServices location="Goa" coords={{ lat: 15.5, lon: 73.8 }} />);
  fireEvent.click(screen.getByRole("button", { name: /send|share/i }));
  await waitFor(() => expect(share).toHaveBeenCalled());
  expect(share.mock.calls[0][0].url).toBe("https://www.google.com/maps?q=12.9716,77.5946");
  delete (navigator as any).share;
});
