import { describe, expect, it } from "vitest";
import { distanceText, isOffRoute, progress, timeText, type LiveRoute } from "@/lib/liveRoute";

// 1.11 km north, then the same east, on the equator.
const route: LiveRoute = {
  line: [
    [0, 0],
    [0.01, 0],
    [0.01, 0.01],
  ],
  metres: 2224,
  seconds: 200,
  steps: [
    { text: "Head north", seconds: 100, at: 0 },
    { text: "Turn right", seconds: 100, at: 1 },
    { text: "Arrive", seconds: 0, at: 2 },
  ],
};

describe("progress along a route", () => {
  it("counts down the distance, the time and the next turn", () => {
    const at = progress(route, { lat: 0.005, lon: 0.0001 });
    expect(at.off).toBeCloseTo(11, 0);
    expect(at.metresLeft).toBeCloseTo(1668, -1);
    expect(at.secondsLeft).toBeCloseTo(150, 0);
    expect(at.next?.text).toBe("Turn right");
    expect(at.next?.metres).toBeCloseTo(556, -1);
    expect(at.later.map((s) => s.text)).toEqual(["Arrive"]);
    expect(at.arrived).toBe(false);
  });

  it("moves on to the turn after once you've made one", () => {
    expect(progress(route, { lat: 0.01, lon: 0.002 }).next?.text).toBe("Arrive");
  });

  it("arrives at the end, and not when merely passing near it", () => {
    expect(progress(route, { lat: 0.01, lon: 0.0099 }).arrived).toBe(true);
    expect(progress(route, { lat: 0.012, lon: 0.01 }).arrived).toBe(false);
  });

  it("doesn't jump to the way back on a road you drive both ways", () => {
    const there: LiveRoute = {
      line: [
        [0, 0],
        [0.01, 0],
        [0, 0.00001],
      ],
      metres: 2224,
      seconds: 200,
      steps: [{ text: "Head north", seconds: 200, at: 0 }],
    };
    expect(progress(there, { lat: 0.002, lon: 0 }, 200).done).toBeLessThan(300);
    expect(progress(there, { lat: 0.002, lon: 0 }, 1900).done).toBeGreaterThan(1900);
  });

  it("allows for a vague GPS before calling you off the route", () => {
    expect(isOffRoute(40, 5)).toBe(false);
    expect(isOffRoute(60, 5)).toBe(true);
    expect(isOffRoute(60, 60)).toBe(false);
    expect(isOffRoute(200, 900)).toBe(true);
  });

  it("says distances and times the way people do", () => {
    expect([distanceText(184), distanceText(1240), distanceText(23_400)]).toEqual([
      "180 m",
      "1.2 km",
      "23 km",
    ]);
    expect([timeText(10), timeText(600), timeText(5400)]).toEqual([
      "1 min",
      "10 min",
      "1 hr 30 min",
    ]);
  });
});
