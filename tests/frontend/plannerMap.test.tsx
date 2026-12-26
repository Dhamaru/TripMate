import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PlannerMap, mapStops, panelTransform } from "@/components/planner/PlannerMap";

const gsapLoaded = vi.fn();
vi.mock("gsap", () => {
  gsapLoaded();
  throw new Error("offline");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (props = {}) =>
  render(
    <PlannerMap
      place="Goa"
      origin="Mumbai"
      days={3}
      people={4}
      drafting={false}
      drafted={false}
      {...props}
    />,
  ).container;
const flat = panelTransform(1, 1);
const secondPanel = (c: Element) => c.querySelectorAll("[data-panel]")[1].getAttribute("transform");

describe("planner map", () => {
  it("has one stop per day and one dot per person", () => {
    const c = show();
    expect([...c.querySelectorAll("[data-stop] text")].map((t) => t.textContent)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(c.querySelectorAll(".map-person")).toHaveLength(4);
    expect(c.textContent).toContain("Mumbai");
  });

  it("copes with nothing typed, one day and very long trips", () => {
    expect(show({ place: "", origin: "", days: 0, people: 0 }).querySelector("[data-stop]")).toBe(
      null,
    );
    expect(mapStops(1)).toHaveLength(1);
    expect(mapStops(NaN)).toEqual([]);
    expect(mapStops(30).map((s) => s.day)).toEqual(
      [...Array(13).keys()].map((i) => i + 1).concat(30),
    );
    expect(show({ people: 50 }).textContent).toContain("+38");
  });

  it("prints the place on the strip only; wide screens have it in big letters below", () => {
    expect(show().querySelector(".map-place")!.textContent).toBe("Goa");
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(show().querySelector(".map-place")).toBe(null);
  });

  it("keeps every stop on the paper, with room for the pin above the last one", () => {
    for (const sheet of [106, 270])
      for (let days = 1; days <= 14; days++)
        for (const { x, y } of mapStops(days, sheet)) {
          expect(x).toBeLessThanOrEqual(385);
          expect(y).toBeGreaterThanOrEqual(35);
          expect(y).toBeLessThanOrEqual(sheet - 30);
        }
  });

  it("joins the folded panels edge to edge", () => {
    for (const open of [0, 0.5, 1]) {
      for (const i of [0, 1, 2]) {
        const [a, b, , , e, f] = panelTransform(i, open)
          .match(/-?[\d.]+/g)!
          .map(Number);
        const next = panelTransform(i + 1, open)
          .match(/-?[\d.]+/g)!
          .map(Number);
        expect(e + a * 100).toBeCloseTo(next[4], 1);
        expect(f + b * 100).toBeCloseTo(next[5], 1);
      }
    }
  });

  it("opens at once, without fetching GSAP, for people who want less motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const c = show({ drafting: true });
    expect(secondPanel(c)).toBe(flat);
    expect(gsapLoaded).not.toHaveBeenCalled();
  });

  it("still opens when GSAP can't be fetched", async () => {
    const c = show({ drafting: true });
    await vi.waitFor(() => expect(secondPanel(c)).toBe(flat));
  });

  it("prints the days when the server says they're written, and the route with the plan", () => {
    const look = (props: object) => {
      const c = show(props);
      return {
        faint: c.querySelectorAll(".map-unwritten").length,
        drawn: c.querySelector("[data-route]")!.getAttribute("stroke-dashoffset") === "0",
      };
    };
    expect(look({ drafting: true, stage: null })).toEqual({ faint: 3, drawn: false });
    expect(look({ drafting: true, stage: "draft" })).toEqual({ faint: 3, drawn: false });
    expect(look({ drafting: true, stage: "places" })).toEqual({ faint: 0, drawn: false });
    expect(look({ drafted: true })).toEqual({ faint: 0, drawn: true });
  });
});
