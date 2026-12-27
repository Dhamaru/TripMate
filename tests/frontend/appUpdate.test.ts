import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canReload, pageVersion, recover, startAppUpdates, useAppUpdate } from "@/lib/appUpdate";
import { apiRequest } from "@/lib/queryClient";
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
    // Closed, with a change still waiting for a yes.
    const messages = [{ id: "1", pendingConfirmations: [{ id: "p" }] }] as never;
    useAgentStore.setState({ isLoading: false, messages });
    expect(canReload()).toBe(false);
    useAgentStore.setState({ messages: [] });
    expect(canReload()).toBe(true);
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

describe("a page older than the server", () => {
  const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const reload = vi.fn();
  let sent: string[];
  let waiting: any;
  let server: string;
  let kept: Map<string, string>;
  const reg: any = {
    active: {},
    get waiting() {
      return waiting;
    },
    update: async () => {},
    addEventListener() {},
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("PROD", true);
    sessionStorage.clear();
    reload.mockClear();
    sent = [];
    waiting = undefined;
    server = "index-new";
    kept = new Map([
      ["workbox-precache-v2-x", '<script src="/assets/index-old.js">'],
      ["saved-map-1", "tiles"],
      ["map-tiles-offline", "tiles"],
      ["trips-api-cache", "trips"],
    ]);
    localStorage.setItem("tripmate-last-user", "me");
    document.head.innerHTML = '<script type="module" src="/assets/index-old.js"></script>';
    document.body.innerHTML = "";
    useAgentStore.setState({ isChatOpen: false, isLoading: false, messages: [] });
    useSavedMaps.setState({ busy: null });
    useAppUpdate.setState({ ready: false, note: "" });
    const sw = new EventTarget() as any;
    sw.controller = {};
    sw.register = async () => reg;
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { serviceWorker: sw }));
    vi.stubGlobal("caches", {
      keys: async () => [...kept.keys()],
      open: async (n: string) => ({ match: async () => new Response(kept.get(n)) }),
      delete: async (n: string) => kept.delete(n),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        server
          ? new Response("{}", {
              status: url.includes("gone") ? 404 : 200,
              headers: { "X-App-Version": server },
            })
          : Promise.reject(new TypeError("offline")),
      ),
    );
    at("/app/home");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    document.head.innerHTML = "";
  });

  it("goes by the name of its main file", () => expect(pageVersion()).toBe("index-old"));

  it("comes back once after a crash, without the old files but with everything else", async () => {
    startAppUpdates(reload);
    const first = recover();
    await settle(500);
    expect(await first).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
    expect([...kept.keys()]).toEqual(["saved-map-1", "map-tiles-offline", "trips-api-cache"]);
    expect(localStorage.getItem("tripmate-last-user")).toBe("me");
    const second = recover();
    await settle(500);
    expect(await second, "no loop").toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("keeps its files when they are current, and when there's no server", async () => {
    startAppUpdates(reload);
    server = "";
    const offline = recover();
    await settle(500);
    expect(await offline).toBe(false);
    server = "index-old";
    const same = recover();
    await settle(500);
    expect(await same).toBe(true);
    expect(kept.has("workbox-precache-v2-x")).toBe(true);
  });

  it("doesn't reload by itself with an Atlas chat open", async () => {
    startAppUpdates(reload);
    useAgentStore.setState({ isChatOpen: true });
    expect(await recover()).toBe(false);
  });

  // One run of the app: startAppUpdates listens for as long as the page lives.
  it("finds out from any answer, waits while someone types, and goes in as they move on", async () => {
    startAppUpdates(reload);
    await settle(70_000);
    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new Event("input"));
    waiting = { postMessage: (m: string) => sent.push(m) };
    await apiRequest("GET", "/api/v1/trips");
    await settle(100);
    expect(useAppUpdate.getState().ready).toBe(true);
    expect(sent).toEqual([]);
    // wouter's own event, on the same screen, then on another.
    window.dispatchEvent(new Event("replaceState"));
    await settle(500);
    expect(sent).toEqual([]);
    at("/app/trips");
    window.dispatchEvent(new Event("pushState"));
    await settle(200);
    expect(sent).toContain("switch");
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
    expect(having(/caches\s*\.keys\(/)).toEqual(["lib/appUpdate.ts", "lib/savedMaps.ts"]);
    expect(having(/caches\s*\.delete\(/)).toEqual([
      "lib/appUpdate.ts",
      "lib/savedMaps.ts",
      "store/authStore.ts",
    ]);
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
