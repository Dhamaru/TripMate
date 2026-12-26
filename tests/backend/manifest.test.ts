// @vitest-environment node
import fs from "fs";
import { describe, expect, it } from "vitest";
import { manifest } from "../../vite.config";

// Width and height are the first fields of a PNG's header.
const size = (src: string) => {
  const png = fs.readFileSync(`client/public/${src}`);
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
};

describe("web app manifest", () => {
  it("has what the Microsoft Store package needs", () => {
    for (const image of [...manifest.icons, ...manifest.screenshots]) {
      expect(size(image.src), image.src).toBe(image.sizes);
    }
    expect(manifest.icons.some((i) => i.purpose === "any" && i.sizes === "512x512")).toBe(true);
    expect(new Set(manifest.screenshots.map((s) => s.form_factor))).toEqual(
      new Set(["wide", "narrow"]),
    );
  });

  it("has shortcuts that open real pages", () => {
    const routes = fs.readFileSync("client/src/components/AppRoutes.tsx", "utf8");
    for (const { url } of manifest.shortcuts) expect(routes).toContain(`path="${url}"`);
  });
});
