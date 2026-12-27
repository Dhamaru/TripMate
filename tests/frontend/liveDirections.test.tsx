import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import L from "leaflet";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ask = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/queryClient", async (orig) => ({ ...(await orig<object>()), apiRequest: ask }));
import { OfflineMaps } from "@/components/OfflineMaps";

// jsdom can draw SVG but fails the check Leaflet does for it.
(L.Browser as { svg: boolean }).svg = true;

let say: (p: unknown) => void;
const gps = { watchPosition: vi.fn(), clearWatch: vi.fn(), getCurrentPosition: vi.fn() };
const at = (latitude: number, longitude: number) =>
  act(async () => say({ coords: { latitude, longitude, accuracy: 8, speed: null } }));

const place = {
  id: "1",
  name: "Fort Aguada",
  address: "Sinquerim, Goa, India",
  display_name: "Fort Aguada, Sinquerim, Goa, India",
  location: { lat: 15.51, lng: 73.81 },
  rough: false,
};
const routes = () => ask.mock.calls.filter((c) => c[1] === "/api/v1/directions");

beforeEach(() => {
  vi.clearAllMocks();
  window.scrollTo = vi.fn() as never;
  gps.watchPosition.mockImplementation((ok) => ((say = ok), 7));
  Object.defineProperty(navigator, "geolocation", { value: gps, configurable: true });
  ask.mockImplementation(async (_m: string, url: string, body: any) => {
    if (url.endsWith("/places")) return Response.json({ items: [place], country: "India" });
    if (url !== "/api/v1/directions") return Response.json([]);
    // North, then east.
    return Response.json({
      line: [
        [body.from.lat, body.from.lon],
        [body.to.lat, body.from.lon],
        [body.to.lat, body.to.lon],
      ],
      metres: 2200,
      seconds: 300,
      steps: [
        { text: "Head north", seconds: 150, at: 0 },
        { text: "Turn right onto Fort Road", seconds: 150, at: 1 },
        { text: "Arrive at your destination", seconds: 0, at: 2 },
      ],
    });
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function setOff() {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <OfflineMaps />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Directions" }));
  fireEvent.change(screen.getByLabelText("Where to?"), { target: { value: "fort ag" } });
  fireEvent.click(await screen.findByRole("option", { name: /Fort Aguada/ }));
  fireEvent.click(screen.getByRole("button", { name: "Start directions" }));
  await at(15.5, 73.8);
  await screen.findByTestId("live-left");
  return view;
}

it("shows the name in bold with the address under it", async () => {
  await setOff();
  fireEvent.change(screen.getByLabelText("Where to?"), { target: { value: "fort agu" } });
  const [name, address] = (await screen.findByRole("option")).querySelectorAll("span");
  expect([name.textContent, address.textContent]).toEqual(["Fort Aguada", place.address]);
  expect(name.className).toContain("font-semibold");
  expect(address.className).toContain("small");
});

it("counts down along the route without asking again, then arrives", async () => {
  await setOff();
  expect(screen.getByTestId("live-next").textContent).toContain("Turn right onto Fort Road");
  await at(15.505, 73.8);
  await at(15.51, 73.804);
  expect(screen.getByTestId("live-next").textContent).toContain("Arrive");
  expect(routes()).toHaveLength(1);
  await at(15.51, 73.81);
  expect(screen.getByText("You've arrived")).toBeTruthy();
});

it("asks for a new route once you've really left it, and not too often", async () => {
  await setOff();
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 11_000);
  await at(15.505, 73.806);
  expect(routes()).toHaveLength(1); // one stray reading
  await at(15.505, 73.8061);
  await waitFor(() => expect(routes()).toHaveLength(2));
  expect(routes()[1][2].from).toEqual({ lat: 15.505, lon: 73.8061 });
  await at(15.5, 73.82);
  await at(15.5, 73.821);
  expect(routes()).toHaveLength(2); // still within ten seconds
  clock.mockReturnValue(Date.now() + 11_000);
  await at(15.5, 73.822);
  await waitFor(() => expect(routes()).toHaveLength(3));
});

it("Stop lets go of the GPS and clears the route", async () => {
  const { container } = await setOff();
  // The page's own map is what fills the screen, and it goes back afterwards.
  expect(container.querySelector(".leaflet-container")).toBeNull();
  expect(screen.getByRole("dialog").querySelector("path.map-route")).toBeTruthy();
  // No update may reload the app meanwhile.
  expect(document.querySelector("[data-hold-update]")).toBeTruthy();
  fireEvent.click(screen.getByTestId("live-stop"));
  expect(gps.clearWatch).toHaveBeenCalledWith(7);
  expect(container.querySelector(".leaflet-container")).toBeTruthy();
  expect(document.querySelector("path.map-route")).toBeNull();
  expect(screen.queryByTestId("live-directions")).toBeNull();
  expect(document.body.style.overflow).toBe("");
});

it("keeps the screen on until you arrive", async () => {
  const release = vi.fn(async () => {});
  const request = vi.fn(async () => ({ released: false, release }));
  Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
  try {
    await setOff();
    expect(request).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    await at(15.51, 73.81);
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    Reflect.deleteProperty(navigator, "wakeLock");
  }
});

it("says so when no road goes there, and still offers Google Maps", async () => {
  const usual = ask.getMockImplementation()!;
  ask.mockImplementation(async (m: string, url: string, b: any) =>
    url === "/api/v1/directions" ? Response.json({}, { status: 422 }) : usual(m, url, b),
  );
  await setOff().catch(() => {});
  expect(screen.getByTestId("live-status").textContent).toMatch(/no road route/);
  expect(
    screen
      .getAllByRole("link", { name: "Open in Google Maps" })
      .some((a) => a.getAttribute("href")!.includes("15.51")),
  ).toBe(true);
});
