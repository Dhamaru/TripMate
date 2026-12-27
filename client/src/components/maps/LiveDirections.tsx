import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Map as LeafletMap } from "leaflet";
import type { useLiveDirections } from "@/hooks/useLiveDirections";
import { directionsUrl } from "@/lib/directions";
import { distanceText, timeText } from "@/lib/liveRoute";

type Props = {
  live: ReturnType<typeof useLiveDirections>;
  mapRef: RefObject<LeafletMap | null>;
  /** Buttons over the map. */
  children: ReactNode;
};

/** Directions, over the whole screen: next turn, map, time left and Stop. Nothing until they start. */
export function LiveDirections(props: Props) {
  return props.live.to && createPortal(<FullScreen {...props} to={props.live.to} />, document.body);
}

function FullScreen({
  live,
  mapRef,
  children,
  to,
}: Props & { to: NonNullable<Props["live"]["to"]> }) {
  const { now, problem, asking, lost, gap } = live;
  const view = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);

  // The page's own map moves in here and back again, so nothing on it is drawn twice.
  useLayoutEffect(() => {
    const map = mapRef.current;
    const box = map?.getContainer();
    const home = box?.parentElement;
    if (!map || !box || !home) return;
    const page = document.querySelector<HTMLElement>(".shell");
    const { overflow } = document.body.style;
    slot.current!.prepend(box);
    document.body.style.overflow = "hidden";
    if (page) page.inert = true;
    view.current!.focus({ preventScroll: true });
    // The bars grow and shrink with what they say, and phones turn.
    const fit = () => map.invalidateSize({ animate: false });
    fit();
    const watch = "ResizeObserver" in window ? new ResizeObserver(fit) : null;
    watch?.observe(slot.current!);
    return () => {
      watch?.disconnect();
      home.prepend(box);
      document.body.style.overflow = overflow;
      if (page) page.inert = false;
      // On leaving the page the map is on its way out too.
      if (!home.isConnected || mapRef.current !== map) return;
      fit();
      box.focus({ preventScroll: true });
    };
  }, [mapRef]);

  const words =
    problem ||
    (lost
      ? "You've left the route. Finding a new one."
      : !now && (asking ? "Finding the way" : "Finding you"));
  return (
    <div
      ref={view}
      className="map-nav"
      role="dialog"
      aria-modal="true"
      aria-label={`Directions to ${to.name}`}
      tabIndex={-1}
      data-hold-update
      data-testid="live-directions"
    >
      <div className="map-nav-top">
        {now?.arrived ? (
          <div role="status">
            <strong>You've arrived</strong>
            <p>
              {gap > 80
                ? `The road ends here. ${to.name} is about ${distanceText(gap)} further on.`
                : `${to.name} is here.`}
            </p>
          </div>
        ) : (
          <>
            {!lost && now?.next && (
              <div data-testid="live-next">
                <strong>{distanceText(now.next.metres)}</strong>
                {/* Read out when the turn changes, not at every metre. */}
                <p aria-live="polite">{now.next.text}</p>
              </div>
            )}
            <p role="status" data-testid="live-status">
              {words}
            </p>
          </>
        )}
      </div>
      <div ref={slot} className="map-nav-map">
        <div className="maps-tools">{children}</div>
      </div>
      <div className="map-nav-end">
        <div>
          {now && !now.arrived && (
            <p data-testid="live-left">
              <strong>{timeText(now.secondsLeft)}</strong>{" "}
              <span>{distanceText(now.metresLeft)}</span>
            </p>
          )}
          <p className="map-nav-to">To {to.name}</p>
        </div>
        <button type="button" className="btn btn-main" onClick={live.stop} data-testid="live-stop">
          {now?.arrived ? "Done" : "Stop"}
        </button>
        <div className="map-nav-more">
          <a className="link" href={directionsUrl(to)} target="_blank" rel="noreferrer">
            Open in Google Maps
          </a>
          <small>Driving only. Road signs come first.</small>
        </div>
      </div>
    </div>
  );
}
