import { useEffect, useRef } from "react";
import L from "leaflet";
import { useTheme } from "@/components/layout/ThemeProvider";
import { useMapTilesNotice } from "@/components/MapTilesNotice";
import type { EmergencyService } from "@/components/EmergencyServices";
import {
  goTo,
  markerIcon,
  popupDirections,
  popupLine,
  popupsInSheet,
  setDark,
  setTiles,
} from "@/lib/leafletMap";

/** You and the help near you. */
export default function EmergencyMap({
  here,
  services,
}: {
  here: { lat: number; lon: number } | null;
  services: EmergencyService[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const pins = useRef<L.LayerGroup | null>(null);
  const dot = useRef<L.Marker | null>(null);
  const { theme } = useTheme();
  const { watchTiles, notice } = useMapTilesNotice();

  useEffect(() => {
    // Scrolling down the page used to catch on the map, which then slid or zoomed away
    // from every pin and looked blank. One finger or the wheel moves the page; two
    // fingers, + and - move the map.
    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    const m = L.map(box.current!, {
      scrollWheelZoom: false,
      dragging: !touch,
      minZoom: 4,
    }).setView([0, 0], 4);
    setTiles(m, "street", watchTiles);
    popupsInSheet(m);
    pins.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = pins.current = dot.current = null;
    };
  }, [watchTiles]);

  useEffect(() => {
    if (map.current) setDark(map.current, theme === "dark");
  }, [theme]);

  // Only a different set of places moves the view; your own steps don't.
  const ids = services.map((s) => `${s.id}${s.latitude},${s.longitude}`).join();
  useEffect(() => {
    if (!map.current || !pins.current) return;
    pins.current.clearLayers();
    const all = here ? [L.latLng(here.lat, here.lon)] : [];
    for (const s of services) {
      if (s.latitude == null || s.longitude == null) continue;
      const popup = document.createElement("div");
      popup.append(
        popupLine("strong", s.name),
        popupLine(
          "span",
          [s.type[0].toUpperCase() + s.type.slice(1), s.address].filter(Boolean).join(", "),
        ),
        popupDirections({ lat: s.latitude, lon: s.longitude }),
      );
      all.push(L.latLng(s.latitude, s.longitude));
      L.marker([s.latitude, s.longitude], { icon: markerIcon("pin"), title: s.name })
        .addTo(pins.current)
        .bindPopup(popup, { autoPanPaddingTopLeft: [62, 12], maxWidth: 220 });
    }
    if (all.length)
      map.current.fitBounds(L.latLngBounds(all), {
        paddingTopLeft: [60, 60],
        paddingBottomRight: [32, 32],
        maxZoom: 15,
        animate: false,
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  useEffect(() => {
    if (!map.current) return;
    if (!here) {
      dot.current?.remove();
      dot.current = null;
      return;
    }
    dot.current ??= L.marker([here.lat, here.lon], {
      icon: markerIcon("me"),
      title: "You are here",
    })
      .addTo(map.current)
      .bindPopup("You are here");
    dot.current.setLatLng([here.lat, here.lon]);
  }, [here]);

  return (
    <div
      className="relative isolate mt-4 h-[45svh] min-h-[280px] overflow-hidden rounded border-2 border-input"
      role="region"
      aria-label="Map of help nearby"
      data-testid="emergency-map"
    >
      <div ref={box} className="relative z-0 h-full w-full" />
      {notice}
      {here && (
        <div className="maps-tools">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => map.current && goTo(map.current, [here.lat, here.lon], 15)}
          >
            Find me
          </button>
        </div>
      )}
    </div>
  );
}
