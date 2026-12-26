import L from "leaflet";
import { afterEach, expect, it, vi } from "vitest";

const gl = vi.hoisted(() => ({ on: {} as Record<string, () => void>, made: 0 }));
vi.mock("@/lib/streetMap", async () => {
  const { default: Leaflet } = await import("leaflet");
  return {
    streets: () => {
      gl.made++;
      const layer = Leaflet.layerGroup() as any;
      layer.getMaplibreMap = () => ({ on: (n: string, f: () => void) => void (gl.on[n] = f) });
      return layer;
    },
  };
});
import { setTiles } from "@/lib/leafletMap";
import { onPhone } from "@/lib/mapSheet";

afterEach(() => {
  gl.made = 0;
  vi.unstubAllGlobals();
});
const map = () => L.map(document.createElement("div")).setView([15.5, 73.8], 12);

it("says when streets show or can't, like any other map picture", async () => {
  const seen: string[] = [];
  const m = map();
  const layer = setTiles(m, "street", (l) => {
    l.on("tileload", () => seen.push("load"));
    l.on("tileerror", () => seen.push("error"));
  });
  await vi.waitFor(() => expect(gl.made).toBe(1));
  gl.on.error();
  gl.on.load();
  expect(seen).toEqual(["error", "load"]);
  layer.redraw();
  await vi.waitFor(() => expect(gl.made).toBe(2));
  expect((layer as unknown as L.LayerGroup).getLayers()).toHaveLength(1);
});

it("draws no streets for someone who switched to Terrain while they loaded", async () => {
  const m = map();
  const street = setTiles(m, "street", () => {});
  const topo = setTiles(m, "topo", () => {}, street);
  await new Promise((r) => setTimeout(r, 20));
  expect(gl.made).toBe(0);
  expect(m.hasLayer(topo)).toBe(true);
  expect(m.getMaxZoom()).toBe(17);
});

it("uses the bottom panel on a phone, upright or on its side", () => {
  const ask = vi.fn(() => ({ matches: true }));
  vi.stubGlobal("matchMedia", ask);
  expect(onPhone()).toBe(true);
  expect(ask).toHaveBeenCalledWith(expect.stringContaining("orientation: landscape"));
});

it.each(["topo", "street"] as const)("opens every %s map credit in a new window", (style) => {
  const m = map();
  setTiles(m, style, () => {});
  const links = [...m.getContainer().querySelectorAll<HTMLAnchorElement>("a[href^=http]")];
  expect(links.every((a) => a.target === "_blank")).toBe(true);
  expect(m.getContainer().textContent).not.toContain("Leaflet");
});
