import fs from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Empty, Still } from "@/components/page/PageParts";
import { ToolAbout } from "@/components/page/ToolAbout";
import { draftSteps } from "@/components/planner/DraftSteps";
import { isStay, stopLabel } from "@/lib/stopType";
import { PHOTOS } from "./photoVeils";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("loading", () => {
  it("shows the logo, with the words for screen readers only", () => {
    render(<Still label="Opening your trip" />);
    const still = screen.getByRole("status");
    expect(still.querySelector(".logo-small")).not.toBeNull();
    expect(screen.getByText("Opening your trip").className).toBe("sr-only");
  });
  it("stays hidden for its first 300ms, and doesn't start over at a handover", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(10_000);
    const first = render(<Still label="Page" />);
    expect(screen.getByRole("status").style.getPropertyValue("--from")).toBe("0ms");
    now.mockReturnValue(10_900);
    first.unmount();
    render(<Still label="Data" />);
    expect(screen.getByRole("status").style.getPropertyValue("--from")).toBe("-900ms");
    cleanup();
    now.mockReturnValue(20_000);
    render(<Still label="Later" />);
    expect(screen.getByRole("status").style.getPropertyValue("--from")).toBe("0ms");
    now.mockRestore();
    const css = fs.readFileSync("client/src/components/page/parts.css", "utf8");
    expect(css).toContain("--t: calc(300ms + var(--from, 0ms))");
  });
});

describe("empty screens", () => {
  it("draws the trail only where nothing has been added, never for a failure", () => {
    const { rerender } = render(<Empty title="Your trips didn't load" />);
    expect(screen.queryByTestId("empty-trail")).toBeNull();
    rerender(<Empty trail title="No trips yet" />);
    const trail = screen.getByTestId("empty-trail");
    expect(trail.querySelectorAll(".trail-card")).toHaveLength(3);
    // Outlines only: no words or numbers that could pass for a real card.
    expect(trail.textContent).toBe("");
    rerender(<Empty trail busy title="Looking for hotels" />);
    expect(screen.getByTestId("empty-trail").getAttribute("data-busy")).toBe("true");
  });
});

describe("what a tool is for", () => {
  beforeEach(() => localStorage.clear());
  it("is open the first time and folded after that", () => {
    const first = render(<ToolAbout tool="weather" />);
    expect(screen.getByTestId("about-weather").hasAttribute("open")).toBe(true);
    first.unmount();
    render(<ToolAbout tool="weather" />);
    expect(screen.getByTestId("about-weather").hasAttribute("open")).toBe(false);
  });
  it("starts folded for Maps on a phone, where it hid the search box", () => {
    const screenIs = (phone: boolean) =>
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: phone && q.includes("max-width") }));
    screenIs(true);
    const phone = render(<ToolAbout tool="maps" />);
    expect(screen.getByTestId("about-maps").hasAttribute("open")).toBe(false);
    phone.unmount();
    localStorage.clear();
    screenIs(false);
    render(<ToolAbout tool="maps" />);
    expect(screen.getByTestId("about-maps").hasAttribute("open")).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("a place to stay", () => {
  it("is called Stay even when it was saved as a sight", () => {
    for (const title of ["Hotel Mandovi", "Check in at Zostel", "Zostel Hostel", "Taj Resort"])
      expect(stopLabel("sightseeing", title), title).toBe("Stay");
    expect(stopLabel("hotel", "Anything")).toBe("Stay");
  });
  it("leaves sights and meals alone", () => {
    for (const title of [
      "Fort Aguada",
      "Hôtel de Ville",
      "Walk near the Taj Hotel",
      "Lodi Gardens",
    ])
      expect(stopLabel("sightseeing", title), title).toBe("Sight");
    expect(stopLabel("restaurant", "Dinner at the hotel")).toBe("Food");
    expect(isStay("sightseeing", "Lunch at the hotel")).toBe(false);
  });
});

describe("planning steps", () => {
  const ask = { destination: "Goa, India", days: 5, budget: 50000, currency: "INR" };
  const look = (...seen: any[]) => draftSteps(seen, ask).map((s) => `${s.step} ${s.state}`);
  it("ticks only what the server said it did", () => {
    expect(look()).toEqual([
      "costs left",
      "research left",
      "draft left",
      "check left",
      "places left",
    ]);
    expect(look("costs", "research")).toEqual([
      "costs done",
      "research doing",
      "draft left",
      "check left",
      "places left",
    ]);
    // It went straight to writing: no tick for research nobody reported.
    expect(look("costs", "draft")[1]).toBe("draft doing");
  });
  it("goes back to writing when a check fails, and says so", () => {
    const steps = draftSteps(["costs", "research", "draft", "check", "redraft"], ask);
    expect(steps.find((s) => s.state === "doing")?.text).toMatch(/didn't fit/);
    expect(steps.find((s) => s.step === "check")?.state).toBe("left");
  });
  it("never claims the simpler plan was checked", () => {
    expect(look("costs", "research", "draft", "check", "backup", "places")).toEqual([
      "costs done",
      "research done",
      "draft done",
      "places doing",
    ]);
  });
  it("uses their place, days and budget, and no percentages", () => {
    const all = draftSteps(["costs"], ask)
      .map((s) => s.text)
      .join(" ");
    expect(all).toMatch(/5 days in Goa/);
    expect(all).toMatch(/50,000/);
    expect(all).not.toMatch(/%/);
  });
});

describe("trip photo", () => {
  // sRGB contrast of the hero's words over `sky` under a veil of #12100e.
  const lum = (rgb: number[]) =>
    rgb
      .map((v) => v / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (ink: number[], sky: number, veil: number) => {
    const back = [18, 16, 14].map((v) => v * veil + sky * (1 - veil));
    return (lum(ink) + 0.05) / (lum(back) + 0.05);
  };
  const css = fs.readFileSync("client/src/components/room/hero.css", "utf8");
  it("keeps 4.5:1 on a white photo and a black one, at its brightest", () => {
    for (const ink of [
      [0xf6, 0xf0, 0xe6],
      [0xec, 0xe4, 0xd8],
    ])
      for (const sky of [0, 255]) expect(contrast(ink, sky, PHOTOS.any)).toBeGreaterThan(4.5);
    expect(css).toContain("--soft: #ece4d8");
  });
  it("opens darker than it ends, and never loses its veil", () => {
    expect(css).toMatch(/\.hero-back::after \{[^}]*opacity: 0\.4/);
    expect(css).toMatch(/\[data-scrolled\] \.hero-back::after \{\s*opacity: 0;/);
    expect(PHOTOS.lowest).toBeGreaterThanOrEqual(0.5);
  });
});
