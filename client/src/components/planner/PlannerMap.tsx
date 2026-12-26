import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import "./plannerMap.css";

const PANELS = [0, 1, 2, 3];
const PANEL_W = 100;
const STRIP_H = 106; // on phones, where the form comes first
const SHEET_H = 270; // beside the form on wide screens
const WIDE = "(min-width: 860px)";
const DIP = 13; // how far a folded edge drops
const MAX_STOPS = 14;
const MAX_DOTS = 12;

/** One panel of a sheet folded like an accordion. `open`: 0 folded, 1 flat. */
export function panelTransform(i: number, open: number): string {
  const width = 0.6 + 0.4 * open;
  const dip = DIP * (1 - open);
  const left = (PANELS.length * PANEL_W * (1 - width)) / 2;
  const slope = ((i % 2 ? -1 : 1) * dip) / PANEL_W;
  const nums = [width, slope, 0, 1, left + i * PANEL_W * width, i % 2 ? dip : 0];
  return `matrix(${nums.map((n) => Number(n.toFixed(4))).join(" ")})`;
}

/** Day numbers to draw, evenly along the route. A long trip ends on its last day. */
export function mapStops(days: number, sheet = STRIP_H) {
  const middle = sheet === STRIP_H ? 51 : sheet * 0.5;
  const swing = sheet === STRIP_H ? 13 : sheet * 0.2;
  const n = Math.min(MAX_STOPS, Math.max(0, Math.floor(days) || 0));
  return Array.from({ length: n }, (_, i) => ({
    day: i === n - 1 ? Math.floor(days) : i + 1,
    x: Math.round(n === 1 ? 250 : 64 + (i * 306) / (n - 1)),
    y: Math.round(middle + swing * Math.sin(i * 1.4 + 0.5)),
  }));
}

/** How far along the route each point is, from 0 to 1. */
export function alongRoute(points: Point[]): number[] {
  let sum = 0;
  const at = points.map((p, i) => {
    if (i) sum += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
    return sum;
  });
  return at.map((d) => (sum ? d / sum : 0));
}

type Point = { x: number; y: number };

/** The road through the points, bending gently. It meets every one of them. */
export function road(points: Point[]): string {
  return points
    .map((p, i) => {
      if (!i) return `M${p.x} ${p.y}`;
      const q = points[i - 1];
      const half = (p.x - q.x) / 2;
      return `C${q.x + half} ${q.y} ${p.x - half} ${p.y} ${p.x} ${p.y}`;
    })
    .join("");
}

// Printed on every sheet, whatever the trip: it is a sketch, not the real place.
const HILLS = [
  "M286 96c22-14 62-10 74 8s0 44-24 50-56-2-66-20 0-28 16-38z",
  "M294 103c17-10 47-7 56 7s0 32-18 37-43-2-50-15 0-21 12-29z",
  "M303 111c11-7 31-5 37 4s0 21-12 24-28-1-33-10 0-14 8-18z",
  "M312 118c6-4 16-3 19 2s0 11-6 13-15 0-17-5 0-8 4-10z",
  "M34 34c18-14 52-14 66 0s2 34-18 40-48 0-56-14-4-18 8-26z",
  "M44 41c12-9 36-9 46 0s1 22-13 26-33 0-39-9-2-12 6-17z",
  "M54 47c8-5 21-5 27 0s1 12-7 14-20 0-23-5-1-6 3-9z",
  "M52 212c20-16 58-14 70 2s0 36-24 42-54-4-60-18 2-18 14-26z",
  "M63 219c13-10 40-9 48 2s0 23-16 27-37-3-42-12 2-12 10-17z",
];
const RIVER = "M-10 176C40 150 74 178 118 158S176 104 214 100 262 60 300 40 360 34 410 6";
const STREAM = "M214 100C206 74 176 66 168 40S176 10 170 -10";
const LANES = [
  "M-10 92C50 84 88 112 136 108S230 150 288 168 370 190 410 180",
  "M136 108C142 160 132 210 150 280",
  "M288 168C280 210 300 240 296 280",
  "M288 168C300 120 268 90 262 -10",
];
const WOODS = [
  "M170 190c16-14 60-14 76 2s10 40-18 44-54 2-64-14-6-22 6-32z",
  "M330 206c14-10 44-8 54 6s4 30-16 32-40 0-46-12-2-18 8-26z",
  "M112 6c14-6 34-4 38 8s-8 24-24 24-26-6-26-16 4-12 12-16z",
];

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

  const [wide, setWide] = useState(() => window.matchMedia?.(WIDE).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(WIDE);
    const look = () => setWide(query.matches);
    query?.addEventListener?.("change", look);
    return () => query?.removeEventListener?.("change", look);
  }, []);
  const high = wide ? SHEET_H : STRIP_H;

  const stops = mapStops(days, high);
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
      // Flat paper still shows its folds, faintly.
      root.style.setProperty("--shade", String(1 - 0.45 * fold.current.open));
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
          const at = alongRoute(JSON.parse(line?.getAttribute("data-route") || "[]")).slice(
            -marks.length,
          );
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
  }, [open, drafting, wide]);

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

  const start = { x: 22, y: Math.round(high * 0.56) };
  const route = [...(origin ? [start] : []), ...stops];
  // Before there are days, a dashed way to nowhere in particular.
  const guess = mapStops(4, high);
  const end = stops[stops.length - 1] ?? guess[3];
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  return (
    <div className="planner-map" aria-hidden="true" data-testid="planner-map">
      <svg ref={svg} viewBox={`-3 -3 406 ${high + DIP + 8}`}>
        <defs>
          <clipPath id={`${id}clip`}>
            <rect width={PANEL_W + 0.5} height={high} />
          </clipPath>
          {/* The light comes from the left, so panels facing it are paler. */}
          {["lit", "dim"].map((side, k) => (
            <linearGradient key={side} id={`${id}${side}`}>
              <stop offset="0" stopColor={k ? "#12100e" : "#fff"} stopOpacity={k ? 0.34 : 0.5} />
              <stop offset="0.12" stopColor={k ? "#12100e" : "#fff"} stopOpacity={k ? 0.2 : 0.16} />
              <stop offset="0.85" stopColor="#12100e" stopOpacity={k ? 0.1 : 0.02} />
              <stop offset="1" stopColor="#12100e" stopOpacity={k ? 0.04 : 0.16} />
            </linearGradient>
          ))}
          <g id={`${id}sheet`}>
            <g transform={wide ? undefined : "translate(0 -54)"} fill="none">
              {WOODS.map((d) => (
                <path key={d} className="map-woods" d={d} />
              ))}
              {HILLS.map((d) => (
                <path key={d} className="map-contour" d={d} />
              ))}
              <path className="map-bank" d={RIVER} />
              <path className="map-river" d={RIVER} />
              <path className="map-river map-stream" d={STREAM} />
              {LANES.map((d) => (
                <path key={d} className="map-lane-edge" d={d} />
              ))}
              {LANES.map((d) => (
                <path key={d} className="map-lane" d={d} />
              ))}
            </g>
            <rect className="map-neat" x={5} y={5} width={390} height={high - 10} />
            {stops.length === 0 && <path className="map-route map-guess" d={road(guess)} />}
            {route.length > 1 && (
              <>
                <path className="map-halo" d={road(route)} />
                <path
                  data-route={JSON.stringify(route)}
                  className="map-route"
                  d={road(route)}
                  pathLength={1}
                  strokeDasharray={1}
                  strokeDashoffset={0}
                />
              </>
            )}
            {origin && (
              <g>
                <circle className="map-start" cx={start.x} cy={start.y} r={4.5} />
                <text className="map-label" x={13} y={start.y + 16}>
                  {cut(origin, 13)}
                </text>
              </g>
            )}
            {stops.map((s, i) => (
              <g key={s.day} data-stop>
                {i === stops.length - 1 ? (
                  <Pin at={s} day={s.day} />
                ) : (
                  <>
                    <circle className="sheet-stop" cx={s.x} cy={s.y} r={8.5} />
                    <text className="map-day" x={s.x} y={s.y + 4}>
                      {s.day}
                    </text>
                  </>
                )}
              </g>
            ))}
            {stops.length === 0 && <Pin at={end} />}
            {place && !wide && (
              <text className="map-place" x={389} y={high - 9}>
                {cut(place.split(",")[0], 28)}
              </text>
            )}
            {Array.from({ length: dots }, (_, i) => (
              <circle key={i} className="map-person" cx={15 + i * 11} cy={high - 14} r={4} />
            ))}
            {people > MAX_DOTS && (
              <text className="map-label" x={13 + dots * 11} y={high - 9.5}>
                +{people - MAX_DOTS}
              </text>
            )}
          </g>
        </defs>
        {PANELS.map((i) => (
          <g key={i} data-panel transform={panelTransform(i, 0)}>
            <rect className="map-paper" width={PANEL_W + 0.3} height={high} />
            <g clipPath={`url(#${id}clip)`}>
              <use href={`#${id}sheet`} x={-i * PANEL_W} />
            </g>
            <rect
              className="map-shade"
              width={PANEL_W + 0.3}
              height={high}
              fill={`url(#${id}${i % 2 ? "dim" : "lit"})`}
            />
            {/* It was folded across too. */}
            <path className="map-crease" d={`M0 ${high / 2}H${PANEL_W}`} />
          </g>
        ))}
      </svg>
    </div>
  );
}

function Pin({ at, day }: { at: Point; day?: number }) {
  return (
    <g transform={`translate(${at.x} ${at.y})`}>
      <ellipse className="map-pin-shadow" cx={6} cy={-1} rx={9} ry={2.6} />
      <path className="sheet-pin" d="M0 0C-4-9-11-14-11-23a11 11 0 1 1 22 0C11-14 4-9 0 0z" />
      {day ? (
        <text className="map-day map-day-pin" y={-19}>
          {day}
        </text>
      ) : (
        <circle className="map-pin-hole" cy={-23} r={4} />
      )}
    </g>
  );
}
