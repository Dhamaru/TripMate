import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (path: string) => readFileSync(`client/src/${path}`, "utf8").replace(/\r\n/g, "\n");
const rules = (sheet: string, selector: string) =>
  [...sheet.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, names]) => names.split(",").some((n) => n.trim().endsWith(selector)))
    .map(([, , body]) => body)
    .join("\n");

describe("styles a browser can't be asked about here", () => {
  it("ships the tall face as fixed cuts, since WebKit misdraws a width range", () => {
    const cuts = [...css("index.css").matchAll(/@font-face\s*\{[^}]*"League Gothic"[^}]*\}/g)];
    expect(cuts.map(([face]) => face.match(/font-stretch: ([^;]+);/)?.[1])).toEqual([
      "100%",
      "75%",
    ]);
  });

  it("sticks the brief beside the plan but not the vote box above it", () => {
    const hero = css("components/room/hero.css");
    expect(rules(hero, ".room-split .brief")).toContain("position: sticky");
    expect(rules(hero, ".room-split .brief-vote")).not.toContain("sticky");
  });
});
