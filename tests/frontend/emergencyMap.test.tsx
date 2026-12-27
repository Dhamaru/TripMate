import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import EmergencyMap from "@/components/maps/EmergencyMap";

vi.mock("@/components/layout/ThemeProvider", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("@/lib/streetMap", () => ({ streets: () => ({ getMaplibreMap: () => null }) }));

const real = window.matchMedia;
afterEach(() => void (window.matchMedia = real));

// The page's own scroll used to be taken by the map, which zoomed or slid off its pins.
it.each([true, false])("leaves the page's scroll alone (touch: %s)", (touch) => {
  window.matchMedia = ((q: string) => ({ matches: touch && /coarse/.test(q) })) as any;
  const { container } = render(<EmergencyMap here={{ lat: 16.53, lon: 80.63 }} services={[]} />);
  const map = container.querySelector(".leaflet-container")!;
  // fireEvent says false when something stopped the browser's own scrolling.
  expect(fireEvent.wheel(map, { deltaY: 240 })).toBe(true);
  expect(map.classList.contains("leaflet-grab")).toBe(!touch);
  expect(container.querySelector(".leaflet-control-zoom")).toBeTruthy();
});
