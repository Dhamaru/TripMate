import { useEffect, useRef } from "react";
import { ORS_CREDIT, type useLiveDirections } from "@/hooks/useLiveDirections";
import { directionsUrl } from "@/lib/directions";
import { distanceText, timeText } from "@/lib/liveRoute";

/** What to do next, how far is left, and Stop. Shows nothing until directions start. */
export function LiveDirections({ live }: { live: ReturnType<typeof useLiveDirections> }) {
  const { to, now, problem, asking, lost, gap } = live;
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that started this is often gone by now, with its pop-up.
  useEffect(() => {
    if (to) heading.current?.focus({ preventScroll: true });
  }, [to]);
  if (!to) return null;

  return (
    <section className="map-going" aria-label="Directions" data-testid="live-directions">
      <h2 ref={heading} tabIndex={-1}>
        {now?.arrived ? "You've arrived" : `To ${to.name}`}
      </h2>
      {now?.arrived ? (
        <p role="status">
          {gap > 80
            ? `The road ends here. ${to.name} is about ${distanceText(gap)} further on.`
            : `${to.name} is here.`}
        </p>
      ) : (
        <>
          {now && (
            <>
              <p className="map-left" data-testid="live-left">
                <strong>{timeText(now.secondsLeft)}</strong>{" "}
                <span>{distanceText(now.metresLeft)}</span>
              </p>
              {!lost && now.next && (
                <p className="map-turn" data-testid="live-next">
                  <span>In {distanceText(now.next.metres)}</span>
                  {/* Read out when the turn changes, not at every metre. */}
                  <strong aria-live="polite">{now.next.text}</strong>
                </p>
              )}
            </>
          )}
          <p role="status" data-testid="live-status">
            {problem ||
              (lost
                ? "You've left the route. Finding a new one."
                : !now && (asking ? "Finding the way" : "Finding you"))}
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn btn-sm" onClick={live.stop} data-testid="live-stop">
          {now?.arrived ? "Done" : "Stop"}
        </button>
        <a
          className="btn btn-ghost btn-sm"
          href={directionsUrl(to)}
          target="_blank"
          rel="noreferrer"
        >
          Open in Google Maps
        </a>
      </div>
      {!now?.arrived && !!now?.later.length && (
        <details>
          <summary>After that</summary>
          <ol className="rows">
            {now.later.map((s, i) => (
              <li key={i} className="flex justify-between gap-4 py-2.5">
                {s.text}
                <span className="flex-none text-muted-foreground">{distanceText(s.metres)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
      <p className="map-credit">
        Driving only. Road signs come first: the map can be out of date. {ORS_CREDIT}
      </p>
    </section>
  );
}
