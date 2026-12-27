import { create } from "zustand";
import type { IPackingListItem, PackingList } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuthStore } from "@/store/authStore";

/**
 * Packing lists save themselves. A change is kept on this device the moment it's
 * made and dropped only once the server has it, so closing the page, a lost
 * connection or someone else's change never costs a tick.
 */
export type Item = IPackingListItem;

/** Which list: "docs", "trip:<id>" or "season:Summer". */
export type Slot = string;

/** What a list is called if the server has none yet, and what it starts with. */
export interface Fresh {
  name: string;
  season?: string;
  tripId?: string;
  items: Item[];
}

interface Draft {
  items: Item[];
  /** The list as it was when these changes began: tells our changes from theirs. */
  base: Item[];
  id?: string;
  version?: string;
  fresh: Fresh;
}

type State = "idle" | "saving" | "saved" | "failed" | "refused";

interface Saves {
  owner: string;
  drafts: Record<Slot, Draft>;
  state: State;
}

export const LISTS = ["/api/v1/packing-lists"];
const KEY = "tripmate-packing:";
const WAIT = 500;
const TRIES = 4;

export const usePackingSaves = create<Saves>(() => ({ owner: "", drafts: {}, state: "idle" }));
const get = usePackingSaves.getState;
const set = usePackingSaves.setState;

const idOf = (l: any) => String(l?._id || l?.id || "");
const versionOf = (l: any) => (l?.updatedAt ? new Date(l.updatedAt).toISOString() : undefined);

export function findList(lists: PackingList[] | undefined, slot: Slot) {
  const [kind, which] = slot.split(":");
  return lists?.find((l) => {
    if (kind === "trip") return String(l.tripId) === which;
    if (l.tripId) return false;
    if (kind === "docs") return l.season === "Documents";
    return l.season === which || l.name.includes(which);
  });
}

const cached = () => queryClient.getQueryData<PackingList[]>(LISTS);

function put(slot: Slot, draft: Draft | null) {
  const { [slot]: _was, ...rest } = get().drafts;
  const drafts = draft ? { ...rest, [slot]: draft } : rest;
  set({ drafts });
  try {
    const key = KEY + get().owner;
    if (Object.keys(drafts).length) localStorage.setItem(key, JSON.stringify(drafts));
    else localStorage.removeItem(key);
  } catch {
    /* storage full or off: the page still holds them */
  }
}

/** Two bags called "Socks" are the first and the second Socks. */
function byName(items: Item[]) {
  const seen = new Map<string, Item>();
  for (const i of items) {
    const name = i.name.toLowerCase();
    let n = 1;
    while (seen.has(`${name}#${n}`)) n++;
    seen.set(`${name}#${n}`, i);
  }
  return seen;
}

const FIELDS = ["packed", "quantity", "category", "is_mandatory"] as const;
const changed = (a: Item, b: Item) => FIELDS.filter((f) => (a[f] ?? null) !== (b[f] ?? null));

/** Our changes since `base`, on top of theirs. */
export function mergeItems(base: Item[], mine: Item[], theirs: Item[]): Item[] {
  const [b, m, t] = [base, mine, theirs].map(byName);
  const out: Item[] = [];
  for (const [k, item] of m) {
    const was = b.get(k);
    const now = t.get(k);
    if (!now) {
      // They removed it, unless we added or changed it.
      if (!was || changed(item, was).length) out.push(item);
      continue;
    }
    const ours = was ? changed(item, was) : FIELDS.filter((f) => f === "packed" && item.packed);
    out.push({ ...now, ...Object.fromEntries(ours.map((f) => [f, item[f]])) });
  }
  for (const [k, item] of t) {
    if (m.has(k)) continue;
    const was = b.get(k);
    if (!was || changed(item, was).length) out.push(item);
  }
  return out;
}

/** Everything unsaved for this person, from this visit or an earlier one. */
export function openPacking(owner: string) {
  if (get().owner !== owner) {
    let drafts = {};
    try {
      drafts = JSON.parse(localStorage.getItem(KEY + owner) || "{}") || {};
    } catch {
      /* nothing kept, or unreadable */
    }
    set({ owner, drafts, state: "idle" });
  } else if (!Object.keys(get().drafts).length) set({ state: "idle" });
  void savePacking();
}

const itemsNow = (slot: Slot, fresh: Fresh) =>
  get().drafts[slot]?.items ?? findList(cached(), slot)?.items ?? fresh.items;

let timer: ReturnType<typeof setTimeout> | undefined;

/** Changes a list at once and saves it shortly after. */
export function editPacking(slot: Slot, fresh: Fresh, change: (items: Item[]) => Item[]) {
  const now = itemsNow(slot, fresh);
  const items = change(now);
  const draft = get().drafts[slot];
  const list = findList(cached(), slot);
  put(
    slot,
    draft
      ? { ...draft, items }
      : { items, base: now, id: list && idOf(list), version: versionOf(list), fresh },
  );
  set({ state: "saving" });
  clearTimeout(timer);
  timer = setTimeout(() => void savePacking(), WAIT);
}

/** Someone else's version is the new starting point; our changes go on top. */
async function catchUp(slot: Slot) {
  const res = await apiRequest("GET", LISTS[0]);
  if (!res.ok) throw new Error(`lists ${res.status}`);
  const lists: PackingList[] = await res.json();
  const theirs = findList(lists, slot);
  const draft = get().drafts[slot];
  if (!draft) return;
  put(
    slot,
    theirs
      ? {
          ...draft,
          items: mergeItems(draft.base, draft.items, theirs.items),
          base: theirs.items,
          id: idOf(theirs),
          version: versionOf(theirs),
        }
      : { ...draft, id: undefined, version: undefined },
  );
}

async function saveOne(slot: Slot, leaving: boolean) {
  // Nothing on the server when this began: a friend or another tab may have made it since.
  if (!get().drafts[slot]?.id) await catchUp(slot);
  for (let i = 0; i < TRIES; i++) {
    const draft = get().drafts[slot];
    if (!draft) return;
    const { items, id, version, fresh } = draft;
    const res = id
      ? await send("PUT", `${LISTS[0]}/${id}`, { items, baseUpdatedAt: version }, leaving)
      : await send("POST", LISTS[0], { ...fresh, items }, leaving);
    if (res.status === 409 || res.status === 404) {
      await catchUp(slot);
      continue;
    }
    if (res.status === 403) {
      put(slot, null);
      await queryClient.invalidateQueries({ queryKey: LISTS });
      throw new Error("refused");
    }
    if (!res.ok) throw new Error(`packing ${res.status}`);
    const saved: PackingList = await res.json();
    await queryClient.cancelQueries({ queryKey: LISTS });
    queryClient.setQueryData<PackingList[]>(LISTS, (old) =>
      old?.some((l) => idOf(l) === idOf(saved))
        ? old.map((l) => (idOf(l) === idOf(saved) ? saved : l))
        : [saved, ...(old ?? [])],
    );
    const after = get().drafts[slot];
    if (!after || after.items === items) return put(slot, null);
    // Ticked while that was on its way: go again from what's saved now.
    put(slot, { ...after, base: items, id: idOf(saved), version: versionOf(saved) });
    i = -1;
  }
  throw new Error("kept changing");
}

const send = (method: string, url: string, body: unknown, leaving: boolean) =>
  apiRequest(method, url, body, 30_000, undefined, leaving);

let running = false;

export async function savePacking(leaving = false): Promise<void> {
  clearTimeout(timer);
  const { owner, drafts } = get();
  // Someone else may be signed in here by now: these wait for their owner.
  const me = idOf(useAuthStore.getState().user);
  if (running || me !== owner || !Object.keys(drafts).length) return;
  running = true;
  set({ state: "saving" });
  let end: State = "saved";
  // Until nothing is waiting: another list may change while this one saves.
  const failed = new Set<Slot>();
  for (;;) {
    const slot = Object.keys(get().drafts).find((s) => !failed.has(s));
    if (!slot || get().owner !== owner) break;
    try {
      await saveOne(slot, leaving);
    } catch (e) {
      failed.add(slot);
      end = (e as Error).message === "refused" ? "refused" : "failed";
    }
  }
  running = false;
  if (get().owner === owner) set({ state: end });
  else void savePacking();
}

if (typeof window !== "undefined") {
  const last = () => void savePacking(true);
  window.addEventListener("pagehide", last);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") last();
    else void savePacking();
  });
  window.addEventListener("online", () => void savePacking());
}
