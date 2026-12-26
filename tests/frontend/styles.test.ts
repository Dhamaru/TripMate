import { readFileSync, readdirSync } from "node:fs";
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

  // Once loaded, a stylesheet stays for every page visited after it.
  it("styles each class on its own in one stylesheet only", () => {
    const owners: Record<string, Set<string>> = {};
    for (const file of readdirSync("client/src", { recursive: true }) as string[]) {
      if (!file.endsWith(".css")) continue;
      const screen = css(file).split("@media print")[0];
      for (const [, names] of screen.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g))
        for (const name of names.split(",")) {
          const alone = name.trim().match(/^\.([\w-]+)$/)?.[1];
          if (alone) (owners[alone] ??= new Set()).add(file);
        }
    }
    expect(Object.keys(owners).length).toBeGreaterThan(100);
    expect(Object.entries(owners).filter(([, files]) => files.size > 1)).toEqual([]);
  });

  it("sticks the brief beside the plan but not the vote box above it", () => {
    const hero = css("components/room/hero.css");
    expect(rules(hero, ".room-split .brief")).toContain("position: sticky");
    expect(rules(hero, ".room-split .brief-vote")).not.toContain("sticky");
  });
});
