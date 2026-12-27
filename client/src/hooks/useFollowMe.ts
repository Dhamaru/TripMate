import { useEffect, useRef, useState, type RefObject } from "react";
import L from "leaflet";
import { useLiveLocation } from "@/hooks/useLiveLocation";
import { followProblem } from "@/lib/geolocationMessage";
import { goTo, markerIcon } from "@/lib/leafletMap";
import { useToast } from "@/hooks/use-toast";

/** The dot for where you are. It moves with you until it's turned off or you leave the page. */
export function useFollowMe(mapRef: RefObject<L.Map | null>) {
  const [on, setOn] = useState(false);
  const { coords, error } = useLiveLocation(on);
  const dot = useRef<L.Marker | null>(null);
  // Once you drag the map it's yours: the dot still moves, the view doesn't.
  const dragged = useRef(false);
  const { toast } = useToast();

  useEffect(() => {
    const map = mapRef.current;
    if (!on || !map) return;
    dragged.current = false;
    const stop = () => void (dragged.current = true);
    map.on("dragstart", stop);
    return () => {
      map.off("dragstart", stop);
      dot.current?.remove();
      dot.current = null;
    };
  }, [on, mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!on || !coords || !map) return;
    const here = L.latLng(coords.lat, coords.lon);
    if (!dot.current) {
      dot.current = L.marker(here, { icon: markerIcon("me"), title: "You are here" })
        .addTo(map)
        .bindPopup("You are here");
      goTo(map, here, 15);
      return;
    }
    dot.current.setLatLng(here);
    if (!dragged.current && !map.getBounds().pad(-0.15).contains(here)) map.panTo(here);
  }, [on, coords, mapRef]);

  useEffect(() => {
    if (!error) return;
    // Anything but a "no" can clear up by itself, so keep listening, and don't
    // speak up over a dropout of a second or two.
    const say = () => {
      if (error.code === 1) setOn(false);
      toast({ title: "Can't find you", description: followProblem(error), variant: "destructive" });
    };
    const t = setTimeout(say, error.code === 1 ? 0 : 4000);
    return () => clearTimeout(t);
  }, [error, toast]);

  return {
    on,
    toggle: () => setOn(!on),
    turn: setOn,
    coords,
    /** Has the map been dragged off you since the last start or Centre on me? */
    dragged,
    centre: () => {
      const map = mapRef.current;
      dragged.current = false;
      if (map && coords) goTo(map, [coords.lat, coords.lon], Math.max(map.getZoom(), 16));
    },
  };
}
