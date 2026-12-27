import { beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import {
  LISTS,
  editPacking,
  mergeItems,
  openPacking,
  savePacking,
  usePackingSaves,
  type Item,
} from "@/lib/packingSaves";

const item = (name: string, packed = false): Item => ({ name, packed, quantity: 1 });
const names = (items: Item[]) => items.map((i) => i.name + (i.packed ? "*" : ""));
const tick = (name: string) => (items: Item[]) =>
  items.map((i) => (i.name === name ? { ...i, packed: true } : i));

describe("merging", () => {
  const base = [item("Hat"), item("Socks"), item("Socks"), item("Torch")];
  it("keeps both people's ticks, additions and removals", () => {
    const mine = [
      item("Hat", true),
      item("Socks"),
      item("Socks", true),
      item("Torch"),
      item("Fins"),
    ];
    const theirs = [item("Hat"), item("Socks", true), item("Socks"), item("Rope")];
    expect(names(mergeItems(base, mine, theirs))).toEqual([
      "Hat*",
      "Socks*",
      "Socks*",
      "Fins",
      "Rope",
    ]);
  });
  it("never drops something we ticked because they removed it", () => {
    expect(names(mergeItems(base, tick("Torch")(base), base.slice(0, 3)))).toContain("Torch*");
  });
});

describe("saving", () => {
  let list: any;
  let version: number;
  let mode: "ok" | "down" | "refuse";
  let writes: string[];
  const slot = "trip:t1";
  const fresh = { name: "Goa Packing List", tripId: "t1", items: [item("Hat"), item("Socks")] };
  const stamp = () => new Date(1e12 + version * 1000).toISOString();
  const answer = () => HttpResponse.json(list);

  beforeEach(() => {
    localStorage.clear();
    queryClient.clear();
    usePackingSaves.setState({ owner: "", drafts: {}, state: "idle" });
    version = 1;
    list = {
      id: "l1",
      tripId: "t1",
      name: "Goa",
      items: [item("Hat"), item("Socks")],
      updatedAt: stamp(),
    };
    mode = "ok";
    writes = [];
    queryClient.setQueryData(LISTS, [list]);
    server.use(
      http.get("*/api/v1/packing-lists", () => HttpResponse.json(list ? [list] : [])),
      http.post("*/api/v1/packing-lists", async ({ request }) => {
        writes.push("POST");
        list = { ...((await request.json()) as any), id: "l2", updatedAt: stamp() };
        return answer();
      }),
      http.put("*/api/v1/packing-lists/:id", async ({ request }) => {
        writes.push("PUT");
        if (mode === "down") return HttpResponse.json({}, { status: 500 });
        if (mode === "refuse") return HttpResponse.json({}, { status: 403 });
        const body = (await request.json()) as any;
        if (body.baseUpdatedAt !== list.updatedAt) return HttpResponse.json({}, { status: 409 });
        version++;
        list = { ...list, items: body.items, updatedAt: stamp() };
        return answer();
      }),
    );
  });
  const done = () => vi.waitFor(() => expect(usePackingSaves.getState().drafts).toEqual({}));

  it("sends quick ticks together, and says saved", async () => {
    editPacking(slot, fresh, tick("Hat"));
    editPacking(slot, fresh, tick("Socks"));
    expect(usePackingSaves.getState().state).toBe("saving");
    await done();
    expect(names(list.items)).toEqual(["Hat*", "Socks*"]);
    expect(writes).toEqual(["PUT"]);
    await vi.waitFor(() => expect(usePackingSaves.getState().state).toBe("saved"));
  });

  it("saves a tick made while the last one was on its way", async () => {
    editPacking(slot, fresh, tick("Hat"));
    const first = savePacking();
    editPacking(slot, fresh, tick("Socks"));
    await first;
    await done();
    expect(names(list.items)).toEqual(["Hat*", "Socks*"]);
  });

  it("puts our tick on top of a friend's change", async () => {
    version++;
    list = { ...list, items: [item("Hat"), item("Socks", true), item("Rope")], updatedAt: stamp() };
    editPacking(slot, fresh, tick("Hat"));
    await savePacking();
    expect(names(list.items)).toEqual(["Hat*", "Socks*", "Rope"]);
  });

  it("keeps a failed change through a reload, and Retry sends it", async () => {
    mode = "down";
    editPacking(slot, fresh, tick("Hat"));
    await savePacking();
    expect(usePackingSaves.getState().state).toBe("failed");
    // A reload: nothing left in memory.
    usePackingSaves.setState({ owner: "someone", drafts: {}, state: "idle" });
    openPacking("");
    expect(names(usePackingSaves.getState().drafts[slot].items)).toEqual(["Hat*", "Socks"]);
    await vi.waitFor(() => expect(usePackingSaves.getState().state).toBe("failed"));
    mode = "ok";
    await savePacking();
    expect(names(list.items)).toEqual(["Hat*", "Socks"]);
    expect(localStorage.length).toBe(0);
  });

  it("makes one list, not two, when there was none", async () => {
    list = null;
    queryClient.setQueryData(LISTS, []);
    editPacking(slot, fresh, tick("Hat"));
    void savePacking();
    editPacking(slot, fresh, tick("Socks"));
    await done();
    expect(writes).toEqual(["POST", "PUT"].slice(0, writes.length));
    expect(names(list.items)).toEqual(["Hat*", "Socks*"]);
  });

  it("puts the list back when this person may only look", async () => {
    mode = "refuse";
    editPacking(slot, fresh, tick("Hat"));
    await savePacking();
    expect(usePackingSaves.getState()).toMatchObject({ drafts: {}, state: "refused" });
  });

  it("never sends one person's changes as another", async () => {
    usePackingSaves.setState({ owner: "asha" });
    editPacking(slot, fresh, tick("Hat"));
    await savePacking();
    expect(writes).toEqual([]);
  });
});
