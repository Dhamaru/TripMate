import { useEffect, useId, useLayoutEffect, useRef } from "react";
import "./plannerMap.css";

const PANELS = [0, 1, 2, 3];
const PANEL_W = 100;
const SHEET_H = 140;
const DIP = 15; // how far a folded edge drops
const MAX_STOPS = 14;
const MAX_DOTS = 12;

/** One panel of a sheet folded like an accordion. `open`: 0 folded, 1 flat. */
export function panelTransform(i: number, open: number): string {
  const width = 0.4 + 0.6 * open;
  const dip = DIP * (1 - open);
  const left = (PANELS.length * PANEL_W * (1 - width)) / 2;
  const slope = ((i % 2 ? -1 : 1) * dip) / PANEL_W;
  const nums = [width, slope, 0, 1, left + i * PANEL_W * width, i % 2 ? dip : 0];
  return `matrix(${nums.map((n) => Number(n.toFixed(4))).join(" ")})`;
}

/** Day numbers to draw, evenly along the route. A long trip ends on its last day. */
export function mapStops(days: number) {
  const n = Math.min(MAX_STOPS, Math.max(0, Math.floor(days) || 0));
  return Array.from({ length: n }, (_, i) => ({
    day: i === n - 1 ? Math.floor(days) : i + 1,
    x: Math.round(n === 1 ? 200 : 60 + (i * 314) / (n - 1)),
    y: Math.round(56 + 26 * Math.sin(i * 1.4 + 0.5)),
  }));
}

/** How far along the route each point is, from 0 to 1. */
export function alongRoute(points: { x: number; y: number }[]): number[] {
  let sum = 0;
  const at = points.map((p, i) => {
    if (i) sum += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
    return sum;
  });
  return at.map((d) => (sum ? d / sum : 0));
}

const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

interface PlannerMapProps {
  place: string;
  origin?: string;
  days: number;
  people: number;
  /** Being drafted: the sheet opens and the route is drawn, once. */
  drafting: boolean;
  /** There's a plan to look at, so the sheet stays open. */
  drafted: boolean;
}

/**
 * A folded map that fills in with the trip details. A sketch: it says nothing
 * the form doesn't, so screen readers skip it. GSAP is only fetched here, and
 * only for people who haven't asked for less motion; without it the map jumps.
 */
export function PlannerMap({ place, origin, days, people, drafting, drafted }: PlannerMapProps) {
  const id = useId().replace(/:/g, "");
  const svg = useRef<SVGSVGElement>(null);
  const fold = useRef({ open: 0 });
  const drawn = useRef(0);

  const stops = mapStops(days);
  const dots = Math.min(MAX_DOTS, Math.max(0, Math.floor(people) || 0));
  const filled = [place, origin, days > 0, people > 0].filter(Boolean).length;
  const open = drafting || drafted ? 1 : filled * 0.15;

  useLayoutEffect(() => {
    const root = svg.current;
    if (!root) return;
    const apply = () => {
      root
        .querySelectorAll("[data-panel]")
        .forEach((p, i) => p.setAttribute("transform", panelTransform(i, fold.current.open)));
      root.style.setProperty("--shade", String(0.16 * (1 - fold.current.open)));
    };
    const line = root.querySelector("[data-route]");
    const marks = [...root.querySelectorAll<SVGElement>("[data-stop]")];
    const showRoute = (shown: boolean) => {
      line?.setAttribute("stroke-dashoffset", shown ? "0" : "1");
      marks.forEach((m) => (m.style.opacity = shown ? "1" : "0"));
    };
    const jump = () => {
      fold.current.open = open;
      apply();
      showRoute(true);
    };
    if (calm()) return jump();
    // Hidden before GSAP arrives, so the whole route doesn't flash up first.
    if (drafting) showRoute(false);
    let gone = false;
    let stop = () => showRoute(true);
    import("gsap")
      .then(({ gsap }) => {
        if (gone) return;
        const t = gsap.timeline();
        t.to(fold.current, {
          open,
          duration: drafting ? 1.4 : 0.6,
          ease: "power2.inOut",
          onUpdate: apply,
        });
        if (drafting) {
          const points = (line?.getAttribute("points") ?? "").split(" ").map((p) => {
            const [x, y] = p.split(",").map(Number);
            return { x, y };
          });
          const at = alongRoute(points).slice(-marks.length);
          const seconds = marks.length * 0.5;
          t.addLabel("draw");
          if (line)
            t.to(
              line,
              { attr: { "stroke-dashoffset": 0 }, duration: seconds, ease: "none" },
              "draw",
            );
          marks.forEach((m, i) =>
            t.to(m, { opacity: 1, duration: 0.2 }, `draw+=${(at[i] ?? 0) * seconds}`),
          );
        }
        stop = () => {
          t.kill();
          showRoute(true);
        };
      })
      .catch(() => !gone && jump());
    return () => {
      gone = true;
      stop();
    };
  }, [open, drafting]);

  // A day just added pops in; days already there stay put.
  useEffect(() => {
    const from = drawn.current;
    drawn.current = stops.length;
    if (stops.length <= from || drafting || calm()) return;
    const added = [...(svg.current?.querySelectorAll("[data-stop]") ?? [])].slice(from);
    let gone = false;
    import("gsap")
      .then(({ gsap }) => {
        if (!gone) gsap.fromTo(added, { opacity: 0 }, { opacity: 1, duration: 0.3, stagger: 0.05 });
      })
      .catch(() => {});
    return () => {
      gone = true;
      added.forEach((m) => ((m as SVGElement).style.opacity = "1"));
    };
  }, [stops.length, drafting]);

  const route = [...(origin ? [{ x: 20, y: 112 }] : []), ...stops];
  return (
    <div className="planner-map" aria-hidden="true" data-testid="planner-map">
      <svg ref={svg} viewBox={`-2 -2 404 ${SHEET_H + DIP + 4}`}>
        <defs>
          <clipPath id={`${id}clip`}>
            <rect width={PANEL_W + 0.5} height={SHEET_H} />
          </clipPath>
          <g id={`${id}sheet`}>
            {route.length > 1 && (
              <polyline
                data-route
                className="map-route"
                points={route.map((p) => `${p.x},${p.y}`).join(" ")}
                pathLength={1}
                strokeDasharray={1}
                strokeDashoffset={0}
              />
            )}
            {origin && (
              <g>
                <circle className="map-start" cx={20} cy={112} r={5} />
                <text className="map-label" x={32} y={117}>
                  {origin.length > 18 ? `${origin.slice(0, 17)}…` : origin}
                </text>
              </g>
            )}
            {stops.map((s) => (
              <g key={s.day} data-stop>
                <circle className="map-stop" cx={s.x} cy={s.y} r={10} />
                <text className="map-day" x={s.x} y={s.y + 4.5}>
                  {s.day}
                </text>
              </g>
            ))}
            {Array.from({ length: dots }, (_, i) => (
              <circle key={i} className="map-person" cx={386 - i * 13} cy={122} r={4.5} />
            ))}
            {people > MAX_DOTS && (
              <text className="map-label map-more" x={386 - dots * 13} y={127}>
                +{people - MAX_DOTS}
              </text>
            )}
          </g>
        </defs>
        {PANELS.map((i) => (
          <g key={i} data-panel transform={panelTransform(i, 0)}>
            <rect className="map-paper" width={PANEL_W} height={SHEET_H} />
            <g clipPath={`url(#${id}clip)`}>
              <use href={`#${id}sheet`} x={-i * PANEL_W} />
            </g>
            {i % 2 === 1 && <rect className="map-shade" width={PANEL_W} height={SHEET_H} />}
          </g>
        ))}
      </svg>
    </div>
  );
}
