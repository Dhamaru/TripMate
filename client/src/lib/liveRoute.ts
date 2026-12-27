// Where you are along a route, worked out on the phone. A new route is asked for only
// when you leave this one, not on every GPS reading.
import { haversineMeters } from "@/lib/geo";

type Point = { lat: number; lon: number };

export interface LiveRoute {
  line: [number, number][];
  metres: number;
  seconds: number;
  steps: { text: string; seconds: number; at: number }[];
}

export interface Progress {
  /** Metres from you to the nearest bit of the route. */
  off: number;
  /** Metres done since the start of the line. */
  done: number;
  metresLeft: number;
  secondsLeft: number;
  /** The next thing to do, and how far off it is. */
  next: { text: string; metres: number } | null;
  later: { text: string; metres: number }[];
  arrived: boolean;
}

export const ARRIVED_WITHIN = 30;

/** `lastDone` settles it where the road doubles back and two bits are equally near. */
export function progress(route: LiveRoute, me: Point, lastDone = 0): Progress {
  const { line, steps } = route;
  // Flat metres around you: fine for the few hundred that matter here.
  const kx = 111_320 * Math.cos((me.lat * Math.PI) / 180);
  const xy = ([lat, lon]: [number, number]) => [(lon - me.lon) * kx, (lat - me.lat) * 111_320];

  const along = [0];
  const near: { off: number; done: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = xy(line[i - 1]);
    const [bx, by] = xy(line[i]);
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const length = haversineMeters(
      { lat: line[i - 1][0], lon: line[i - 1][1] },
      { lat: line[i][0], lon: line[i][1] },
    );
    near.push({ off: Math.hypot(ax + t * dx, ay + t * dy), done: along[i - 1] + t * length });
    along.push(along[i - 1] + length);
  }
  const closest = Math.min(...near.map((n) => n.off));
  const { off, done } = near
    .filter((n) => n.off <= closest + 15)
    .reduce((a, b) => (Math.abs(b.done - lastDone) < Math.abs(a.done - lastDone) ? b : a));

  const total = along[along.length - 1];
  const starts = steps.map((s) => along[Math.min(s.at, along.length - 1)]);
  // Time left: the whole of every step to come, and the rest of this one.
  const secondsLeft = steps.reduce((sum, s, i) => {
    const end = starts[i + 1] ?? total;
    if (end <= done) return sum;
    const rest = starts[i] >= done ? 1 : (end - done) / (end - starts[i]);
    return sum + s.seconds * rest;
  }, 0);
  const [next = null, ...later] = steps
    .map((s, i) => ({ text: s.text, metres: starts[i] - done }))
    .filter((s, i) => i > 0 && s.metres > 0);

  return {
    off,
    done,
    metresLeft: total - done,
    secondsLeft,
    next,
    later,
    arrived: total - done < ARRIVED_WITHIN && off < 50,
  };
}

/** Far enough from the line to need a new one, given how sure the GPS is. */
export const isOffRoute = (off: number, accuracy = 0) =>
  off > Math.min(150, Math.max(50, accuracy + 25));

export const distanceText = (m: number) =>
  m >= 1000 ? `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km` : `${Math.round(m / 10) * 10} m`;

export function timeText(seconds: number) {
  const min = Math.max(1, Math.round(seconds / 60));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} hr ${min % 60} min`;
}
