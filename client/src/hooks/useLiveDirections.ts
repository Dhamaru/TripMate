import { useEffect, useRef, useState, type RefObject } from "react";
import L from "leaflet";
import type { useFollowMe } from "@/hooks/useFollowMe";
import { useKeepAwake } from "@/hooks/useKeepAwake";
import { reducedMotion } from "@/lib/leafletMap";
import { isOffRoute, progress, type LiveRoute, type Progress } from "@/lib/liveRoute";
import { apiRequest } from "@/lib/queryClient";

export interface Destination {
  lat: number;
  lon: number;
  name: string;
}

export const ORS_CREDIT = "© openrouteservice by HeiGIT | Data from OpenStreetMap";
const CREDIT_LINK =
  '&copy; <a href="https://openrouteservice.org" target="_blank" rel="noreferrer">openrouteservice</a> by HeiGIT | Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

const PROBLEMS: Record<number, string> = {
  422: "There's no road route to there from where you are.",
  429: "Too many people are asking for directions. Trying again in a minute.",
  503: "Live directions aren't working right now.",
};

/** Driving directions from where you are, kept going as you move. Turns `follow` on and off with it. */
export function useLiveDirections(
  mapRef: RefObject<L.Map | null>,
  follow: ReturnType<typeof useFollowMe>,
) {
  const [to, setTo] = useState<Destination | null>(null);
  const [route, setRoute] = useState<LiveRoute | null>(null);
  const [now, setNow] = useState<Progress | null>(null);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const [lost, setLost] = useState(false);
  /** Goes up when it's time to ask again, for someone standing still. */
  const [again, setAgain] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const drawn = useRef<L.LayerGroup | null>(null);
  const trip = useRef({ done: 0, offTicks: 0, nextAsk: 0, zoomed: false, arrived: false });
  const request = useRef<AbortController | null>(null);
  const { on, coords } = follow;
  useKeepAwake(!!to && !now?.arrived);

  const clear = () => {
    clearTimeout(timer.current);
    request.current?.abort();
    request.current = null;
    drawn.current?.remove();
    drawn.current = null;
    trip.current = { done: 0, offTicks: 0, nextAsk: 0, zoomed: false, arrived: false };
    setRoute(null);
    setNow(null);
    setProblem("");
    setAsking(false);
    setLost(false);
  };
  const start = (place: Destination) => {
    clear();
    // Left open, it would sit over the route.
    mapRef.current?.closePopup();
    setTo(place);
    follow.turn(true);
  };
  const stop = () => {
    clear();
    setTo(null);
    follow.turn(false);
  };

  const ask = async (from: { lat: number; lon: number }, place: Destination, first: boolean) => {
    const mine = new AbortController();
    request.current = mine;
    setAsking(true);
    let status = 0;
    let got: LiveRoute | null = null;
    try {
      const res = await apiRequest(
        "POST",
        "/api/v1/directions",
        { from: { lat: from.lat, lon: from.lon }, to: { lat: place.lat, lon: place.lon } },
        15_000,
        mine.signal,
      );
      status = res.status;
      const body = await res.json().catch(() => null);
      if (res.ok && body?.line?.length > 1) got = body;
    } catch {
      /* no connection: said below */
    }
    if (request.current !== mine) return; // stopped, or somewhere else picked
    request.current = null;
    setAsking(false);
    trip.current.nextAsk = Date.now() + (status === 429 ? 60_000 : 10_000);
    if (!got) {
      const wait = trip.current.nextAsk - Date.now();
      // Asking again can't help with these two unless you've moved on by then.
      if (status === 422 || status === 503) trip.current.nextAsk = Date.now() + 5 * 60_000;
      else timer.current = setTimeout(() => setAgain((n) => n + 1), wait);
      return setProblem(
        PROBLEMS[status] ?? "Can't get directions without a connection. Still trying.",
      );
    }
    setProblem("");
    trip.current.done = 0;
    trip.current.offTicks = 0;
    setLost(false);
    setRoute(got);
    const map = mapRef.current;
    if (!map) return;
    drawn.current?.remove();
    drawn.current = L.layerGroup([
      // Light under blue: reads over any tile, light or dark. The order line is dashed.
      L.polyline(got.line, { color: "#ffffff", weight: 10, opacity: 0.95, interactive: false }),
      L.polyline(got.line, {
        color: "#1a66d9",
        weight: 6,
        interactive: false,
        className: "map-route",
        attribution: CREDIT_LINK,
      }),
    ]).addTo(map);
    if (first)
      // The place itself can be set back from where the road ends.
      map.fitBounds(L.latLngBounds(got.line).extend([place.lat, place.lon]), {
        paddingTopLeft: [60, 72],
        paddingBottomRight: [48, 32],
        maxZoom: 16,
        animate: !reducedMotion(),
      });
  };

  // Every reading: move along the line, or ask for a new one if you've left it.
  useEffect(() => {
    if (!to || !coords || trip.current.arrived) return;
    const t = trip.current;
    if (!route) {
      if (!request.current && Date.now() >= t.nextAsk) void ask(coords, to, true);
      return;
    }
    const at = progress(route, coords, t.done);
    t.offTicks = isOffRoute(at.off, coords.accuracy) ? t.offTicks + 1 : 0;
    if (t.offTicks === 0) {
      setLost(false);
      t.done = at.done;
      setNow(at);
      if (at.arrived) {
        t.arrived = true;
        request.current?.abort();
        request.current = null;
        setAsking(false);
        setProblem("");
      }
      // The whole route first; once you set off, the road in front of you.
      if (at.done > 40 && !t.zoomed && !follow.dragged.current) {
        t.zoomed = true;
        follow.centre();
      }
      return;
    }
    // One stray reading isn't a wrong turn.
    if (t.offTicks < 2) return;
    setLost(true);
    if (!request.current && Date.now() >= t.nextAsk) void ask(coords, to, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to, coords, route, again]);

  // Saying no to location, or Stop following, ends directions too.
  useEffect(() => {
    if (to && !on) {
      clear();
      setTo(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      request.current?.abort();
      request.current = null;
    },
    [],
  );

  return {
    to,
    now,
    problem,
    asking,
    /** You've left the line, and the new one isn't here yet. */
    lost,
    /** Metres from the end of the road to the place itself. */
    gap: to && route ? L.latLng(route.line[route.line.length - 1]).distanceTo([to.lat, to.lon]) : 0,
    start,
    stop,
  };
}
