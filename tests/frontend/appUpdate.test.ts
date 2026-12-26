import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { canReload } from "@/lib/appUpdate";
import { useSavedMaps } from "@/lib/savedMaps";
import { useAgentStore } from "@/store";

const at = (url: string) => history.replaceState({}, "", url);

describe("when an update may reload the page", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    useAgentStore.setState({ isChatOpen: false, isLoading: false });
    useSavedMaps.setState({ busy: null });
    at("/app/home");
  });

  it("may on an ordinary screen", () => expect(canReload()).toBe(true));

  it("never while planning a trip or following a route", () => {
    for (const url of ["/app/planner", "/app/planner?destination=Goa", "/app/maps"]) {
      at(url);
      expect(canReload(), url).toBe(false);
    }
  });

  it("never while Atlas is open or answering", () => {
    useAgentStore.setState({ isChatOpen: true });
    expect(canReload()).toBe(false);
    useAgentStore.setState({ isChatOpen: false, isLoading: true });
    expect(canReload()).toBe(false);
  });

  it("never while a field has the cursor, a dialog is open or a map is downloading", () => {
    document.body.innerHTML = "<textarea></textarea>";
    document.querySelector("textarea")!.focus();
    expect(canReload()).toBe(false);
    document.body.innerHTML = '<div role="dialog"></div>';
    expect(canReload()).toBe(false);
    document.body.innerHTML = "";
    useSavedMaps.setState({ busy: { tripId: "t", done: 1, total: 9, bytes: 1 } });
    expect(canReload()).toBe(false);
  });
});

describe("saved maps survive updates", () => {
  const files = (dir: string): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((f) =>
        f.isDirectory()
          ? files(`${dir}/${f.name}`)
          : /\.tsx?$/.test(f.name)
            ? `${dir}/${f.name}`
            : [],
      );
  const src = path.resolve("client/src").replace(/\\/g, "/");
  const having = (text: RegExp) =>
    files(src)
      .filter((f) => text.test(fs.readFileSync(f, "utf8")))
      .map((f) => f.slice(src.length + 1))
      .sort();

  it("nothing but the maps' own code goes through every cache or removes the app's storage", () => {
    expect(having(/caches\s*\.keys\(/)).toEqual(["lib/savedMaps.ts"]);
    expect(having(/caches\s*\.delete\(/)).toEqual(["lib/savedMaps.ts", "store/authStore.ts"]);
    expect(having(/\.unregister\(|localStorage\.clear\(|deleteDatabase\(/)).toEqual([]);
  });

  it("the new version only clears caches the app's own files use", () => {
    const sw = fs.readFileSync(`${src}/sw.ts`, "utf8");
    // Workbox's cleanup looks for "-precache-" in the name.
    expect(sw).not.toMatch(/caches\s*\.(delete|keys)\(/);
    const names = /"saved-map-"|"map-tiles-offline"/;
    expect(having(names)).toEqual(
      expect.arrayContaining(["lib/savedMaps.ts", "lib/offlineTiles.ts"]),
    );
    expect("saved-map- map-tiles-offline").not.toContain("-precache-");
  });

  it("the new version waits instead of taking over at once", () => {
    const sw = fs.readFileSync(`${src}/sw.ts`, "utf8");
    expect(sw).not.toMatch(/^self\.skipWaiting\(\)/m);
  });
});
