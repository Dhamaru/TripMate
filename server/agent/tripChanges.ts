// What Atlas can change on a trip, as plain data: checked, described and applied here,
// with no database and no model. tripEdits.ts collects a question's changes and saves them.

import { nanoid } from "nanoid";

type Stop = Record<string, any>;
type Expense = Record<string, any>;

export interface Plan {
  itinerary: { activities?: Stop[]; [k: string]: unknown }[];
  expenses: Expense[];
}

interface Spot {
  day: number;
  index: number;
  item: Stop;
}
/** One item as it was and as it became. `null`: it wasn't there. */
export interface Restore {
  of: "stop" | "expense";
  id: string;
  before: Spot | null;
  after: Spot | null;
}

/** `ref` is the stop's id, or its title on trips saved before stops had ids. */
export type Change =
  | { kind: "addStop"; day: number; stop: Stop }
  | { kind: "editStop"; day: number; ref: string; set: Stop; replace?: boolean }
  | { kind: "moveStop"; day: number; ref: string; to: number; set?: Stop }
  | { kind: "removeStop"; day: number; ref: string }
  | { kind: "replaceDay"; day: number; stops: Stop[]; seen: string }
  | { kind: "pinStops"; pins: { day: number; ref: string; lat: number; lon: number }[] }
  | { kind: "addExpense"; expense: Expense }
  | { kind: "editExpense"; id: string; set: Expense }
  | { kind: "removeExpense"; id: string }
  | { kind: "restore"; items: Restore[] };

/** Why a change can't be made, in words the person could be told. */
export class ChangeError extends Error {}

// ---- How much asking a change needs. Decided here, never by the model. ----

const RISKY = new Set<Change["kind"]>(["removeStop", "replaceDay", "editExpense", "removeExpense"]);

const setsPrice = (c: Change) => "set" in c && !!c.set && PRICES.some((k) => k in c.set!);

/** One small change that Undo can take back is just made. Anything more, or a price, is asked about first. */
export const needsCard = (changes: Change[], otherCards = 0) =>
  changes.length + otherCards > 1 ||
  changes.some((c) => RISKY.has(c.kind) || (c.kind === "editStop" && c.replace) || setsPrice(c));

// ---- Reading and comparing ----

const nameOf = (stop: any) =>
  String(stop?.title ?? "")
    .trim()
    .toLowerCase();

export const minutes = (time?: unknown): number | null => {
  const m = String(time ?? "").match(/(\d+):(\d+)\s*(AM|PM)?/i);
  if (!m) return null;
  let hour = Number(m[1]);
  if (m[3]?.toUpperCase() === "PM" && hour !== 12) hour += 12;
  if (m[3]?.toUpperCase() === "AM" && hour === 12) hour = 0;
  return hour * 60 + Number(m[2]);
};

const PRICES = ["cost", "entryFee"];
export const hasPin = (stop: any) => (stop?.lat ?? stop?.latitude) != null;

export function sameValue(key: string, a: unknown, b: unknown): boolean {
  if (PRICES.includes(key)) return Number(a || 0) === Number(b || 0);
  if (key === "time" && minutes(a) !== null) return minutes(a) === minutes(b);
  if ((a ?? "") === "" && (b ?? "") === "") return true;
  return typeof a === "object" || typeof b === "object"
    ? stable(a) === stable(b)
    : String(a).trim() === String(b).trim();
}

/** The same text for the same content, whatever order its keys are in. */
function stable(value: unknown): string {
  return JSON.stringify(value ?? null, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

// Not edits: friends voting, and pins or ids the server fills in by itself.
const VOTES = ["votes", "vibeSignals", "userVotes", "myVote"];
function asEdited(item: Stop, ignorePin: boolean): string {
  const rest: Stop = { ...item };
  for (const k of [...VOTES, "_id", ...(ignorePin ? ["lat", "lon"] : [])]) delete rest[k];
  return stable(rest);
}

export const fingerprint = (stops: Stop[] = []) =>
  stops.map((s) => asEdited({ ...s, id: undefined }, true)).join("\n");

export const planOf = (trip: any): Plan =>
  JSON.parse(JSON.stringify({ itinerary: trip.itinerary || [], expenses: trip.expenses || [] }));

function dayOf(plan: Plan, day: number): Stop[] {
  const found = plan.itinerary[day];
  if (!found) {
    throw new ChangeError(
      `There is no Day ${day + 1}: the trip has ${plan.itinerary.length} days.`,
    );
  }
  return (found.activities ??= []);
}

const listed = (stops: Stop[]) =>
  stops.map((s) => [s.time, `"${s.title}"`].filter(Boolean).join(" ")).join(", ") || "nothing";

/** By id anywhere on the trip, else by name on that day. Two of the same name is a question. */
export function findStop(plan: Plan, day: number, ref: string): Spot {
  for (const [d, { activities = [] }] of plan.itinerary.entries()) {
    const index = activities.findIndex((s) => s.id && s.id === ref);
    if (index >= 0) return { day: d, index, item: activities[index] };
  }
  const stops = dayOf(plan, day);
  const matches = stops.flatMap((s, i) => (nameOf(s) === nameOf({ title: ref }) ? [i] : []));
  if (matches.length === 1) return { day, index: matches[0], item: stops[matches[0]] };
  throw new ChangeError(
    matches.length
      ? `More than one stop on Day ${day + 1} is called that: ${listed(matches.map((i) => stops[i]))}. Ask which one, or use its id.`
      : `No such stop on Day ${day + 1}, which has ${listed(stops)}. Ask which one they mean.`,
  );
}

function findExpense(plan: Plan, id: string) {
  const index = plan.expenses.findIndex((e) => e.id === id);
  if (index >= 0) return { index, item: plan.expenses[index] };
  const choices = plan.expenses.map((e) => nameExpense(e)).join(", ") || "none";
  throw new ChangeError(`No such expense. The logged ones: ${choices}. Ask which one they mean.`);
}

// ---- Editing ----

/** Another place in the same slot, not the same stop under a longer or shorter name. */
export function isReplacement(stop: Stop, set: Stop) {
  const [was, now] = [nameOf(stop), nameOf(set)];
  return Boolean(was && now && !was.includes(now) && !now.includes(was));
}

/** A stop with changes on it. What's left out stays as it was, except when another place
 * goes there: that must not keep the old one's price, address or map pin. */
export function editStop(stop: Stop, set: Stop): Stop {
  const slot = ["time", "duration_minutes"].filter((k) => stop[k] != null);
  const kept = isReplacement(stop, set) ? Object.fromEntries(slot.map((k) => [k, stop[k]])) : stop;
  return { ...kept, ...set, id: stop.id };
}

/** The new list for a day, each stop that was already there keeping what was left out. */
export function editDay(stops: Stop[], next: Stop[]): Stop[] {
  return next.map((stop) => {
    const old =
      stops.find((s) => stop.id && s.id === stop.id) ??
      stops.find((s) => nameOf(stop) && nameOf(s) === nameOf(stop));
    return old ? editStop(old, stop) : { ...stop, id: nanoid(8) };
  });
}

const byTime = (stops: Stop[]) =>
  // No time set: after the stops that have one.
  stops.sort((a, b) => (minutes(a.time) ?? 1440) - (minutes(b.time) ?? 1440));

/** Changes `plan` in place. Throws if it can't, so a list is applied whole or not at all. */
export function applyChange(plan: Plan, change: Change): void {
  switch (change.kind) {
    case "addStop":
      dayOf(plan, change.day).push(change.stop);
      byTime(dayOf(plan, change.day));
      return;
    case "editStop": {
      const at = findStop(plan, change.day, change.ref);
      dayOf(plan, at.day)[at.index] = editStop(at.item, change.set);
      if ("time" in change.set) byTime(dayOf(plan, at.day));
      return;
    }
    case "moveStop": {
      const at = findStop(plan, change.day, change.ref);
      const to = dayOf(plan, change.to);
      if (at.day === change.to) throw new ChangeError(`It's already on Day ${change.to + 1}.`);
      dayOf(plan, at.day).splice(at.index, 1);
      to.push(change.set ? editStop(at.item, change.set) : at.item);
      byTime(to);
      return;
    }
    case "removeStop": {
      const at = findStop(plan, change.day, change.ref);
      dayOf(plan, at.day).splice(at.index, 1);
      return;
    }
    case "replaceDay":
      if (fingerprint(dayOf(plan, change.day)) !== change.seen) {
        throw new ChangeError(`Day ${change.day + 1} was changed by someone in the meantime.`);
      }
      plan.itinerary[change.day].activities = byTime(
        editDay(dayOf(plan, change.day), change.stops),
      );
      return;
    case "pinStops":
      for (const { day, ref, lat, lon } of change.pins) {
        Object.assign(findStop(plan, day, ref).item, { lat, lon });
      }
      return;
    case "addExpense":
      plan.expenses.push(change.expense);
      return;
    case "editExpense":
      Object.assign(findExpense(plan, change.id).item, change.set);
      return;
    case "removeExpense":
      plan.expenses.splice(findExpense(plan, change.id).index, 1);
      return;
    case "restore":
      for (const item of change.items) putBack(plan, item);
  }
}

function putBack(plan: Plan, { of, id, before, after }: Restore) {
  const lists = of === "stop" ? plan.itinerary.map((d) => (d.activities ??= [])) : [plan.expenses];
  const day = lists.findIndex((l) => l.some((s) => s.id === id));
  const now = day < 0 ? null : lists[day].find((s) => s.id === id)!;
  const name = (after ?? before)!.item;
  // The background map lookup may have added a pin since: nobody edited that.
  const noPin = Boolean(after && !hasPin(after.item));
  const untouched = after
    ? now && day === after.day && asEdited(now, noPin) === asEdited(after.item, noPin)
    : !now;
  if (!untouched) {
    throw new ChangeError(
      `${of === "stop" ? `"${name.title}"` : nameExpense(name)} has been changed since then, so it was left as it is now.`,
    );
  }
  if (now) lists[day].splice(lists[day].indexOf(now), 1);
  if (!before) return;
  if (!lists[before.day]) throw new ChangeError(`Day ${before.day + 1} isn't there any more.`);
  const votes = Object.fromEntries(VOTES.filter((k) => now?.[k] != null).map((k) => [k, now![k]]));
  lists[before.day].splice(before.index, 0, { ...before.item, ...votes });
}

/** Votes are taken from the stop as it is when it's put back, and name who voted. */
const withoutVotes = (spot: Spot | null): Spot | null =>
  spot && {
    ...spot,
    item: Object.fromEntries(Object.entries(spot.item).filter(([k]) => !VOTES.includes(k))),
  };

/** Everything that differs between two plans, item by item, so it can be put back. */
export function undoFor(before: Plan, after: Plan): Change {
  const spots = (plan: Plan, of: Restore["of"]) => {
    const lists = of === "stop" ? plan.itinerary.map((d) => d.activities ?? []) : [plan.expenses];
    return new Map(
      lists.flatMap((l, day) => l.map((item, index) => [item.id, { day, index, item }] as const)),
    );
  };
  const items = (["stop", "expense"] as const).flatMap((of) => {
    const [was, is] = [spots(before, of), spots(after, of)];
    return [...new Set([...was.keys(), ...is.keys()])].flatMap((id): Restore[] => {
      const [a, b] = [was.get(id) ?? null, is.get(id) ?? null];
      const same = a && b && a.day === b.day && stable(a.item) === stable(b.item);
      return same ? [] : [{ of, id, before: withoutVotes(a), after: withoutVotes(b) }];
    });
  });
  return { kind: "restore", items };
}

// ---- Saying it in plain words ----

const SYMBOLS: Record<string, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  AUD: "A$",
  CAD: "C$",
};
export const money = (amount: unknown, currency: unknown) =>
  `${SYMBOLS[String(currency).toUpperCase()] ?? `${currency || ""} `}${amount}`.trim();

export const short = (value: unknown, max = 80) => {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const LABELS: Record<string, string> = {
  title: "name",
  time: "time",
  cost: "price",
  entryFee: "ticket",
  notes: "notes",
  description: "description",
  duration_minutes: "length",
  address: "address",
  location: "address",
  type: "kind",
  category: "kind",
  amount: "amount",
};

const nameExpense = (e: Expense) =>
  `${money(e.amount, e.currency)} ${short(e.description || e.category)}`.trim();

/** "time from 7:00 PM to 8:00 PM". Only what really differs, never an internal name. */
function differences(before: Stop, after: Stop, currency: string): string {
  const say = (key: string, v: unknown) => {
    if (PRICES.includes(key)) return Number(v) ? money(v, currency) : "";
    return key === "duration_minutes" && v ? `${v} minutes` : short(v);
  };
  const said = new Map<string, string>();
  for (const key of new Set([...Object.keys(after), ...PRICES])) {
    const label = LABELS[key];
    if (!label || said.has(label) || sameValue(key, before[key], after[key])) continue;
    const [from, to] = [say(key, before[key]), say(key, after[key]) || "nothing"];
    said.set(label, from ? `${label} from ${from} to ${to}` : `${label} set to ${to}`);
  }
  return [...said.values()].join(", ");
}

const about = (stop: Stop, currency: string) =>
  [
    stop.time && `at ${stop.time}`,
    ...PRICES.map((k) => Number(stop[k]) && money(stop[k], currency)),
  ]
    .filter(Boolean)
    .map((x) => `, ${x}`)
    .join("");

/** One line for one change. Call it before the change is applied to `plan`. */
export function describe(plan: Plan, change: Change, currency: string, done = false): string {
  const verb = (now: string, past: string) => (done ? past : now);
  switch (change.kind) {
    case "addStop":
      return `${verb("Add", "Added")} "${short(change.stop.title)}" to Day ${change.day + 1}${about(change.stop, currency)}`;
    case "editStop": {
      const at = findStop(plan, change.day, change.ref);
      const after = editStop(at.item, change.set);
      if (change.replace) {
        return `${verb("Replace", "Replaced")} "${short(at.item.title)}" with "${short(after.title)}" on Day ${at.day + 1}${about(after, currency)}`;
      }
      return `${verb("Change", "Changed")} "${short(at.item.title)}" on Day ${at.day + 1}: ${differences(at.item, after, currency) || "its place on the map"}`;
    }
    case "moveStop": {
      const at = findStop(plan, change.day, change.ref);
      const also = change.set && differences(at.item, editStop(at.item, change.set), currency);
      return `${verb("Move", "Moved")} "${short(at.item.title)}" from Day ${at.day + 1} to Day ${change.to + 1}${also ? `, ${also}` : ""}`;
    }
    case "removeStop": {
      const at = findStop(plan, change.day, change.ref);
      return `${verb("Remove", "Removed")} "${short(at.item.title)}" from Day ${at.day + 1}`;
    }
    case "replaceDay": {
      const was = dayOf(plan, change.day);
      const next = editDay(was, change.stops);
      const kept = (s: Stop) => was.find((w) => w.id && w.id === s.id);
      const names = (stops: Stop[]) => stops.map((s) => `"${short(s.title)}"`).join(", ");
      const gone = was.filter((w) => !next.some((n) => n.id === w.id));
      const fresh = next.filter((n) => !kept(n));
      const edits = next.flatMap((n) => {
        const old = kept(n);
        const what = old && differences(old, n, currency);
        return what ? [`"${short(old.title)}" ${what}`] : [];
      });
      const parts = [
        gone.length && `${verb("remove", "removed")} ${names(gone)}`,
        fresh.length &&
          `${verb("add", "added")} ${fresh.map((s) => `"${short(s.title)}"${about(s, currency)}`).join("; ")}`,
        edits.length && `${verb("change", "changed")} ${edits.join("; ")}`,
      ].filter(Boolean);
      return `Day ${change.day + 1}: ${parts.join("; ")}`;
    }
    case "pinStops":
      return `${verb("Put", "Put")} ${change.pins.length === 1 ? "1 stop" : `${change.pins.length} stops`} on the map`;
    case "addExpense":
      return `${verb("Add", "Added")} expense ${nameExpense(change.expense)}`;
    case "editExpense": {
      const { item } = findExpense(plan, change.id);
      const after = { ...item, ...change.set };
      const [was, now] = [money(item.amount, item.currency), money(after.amount, after.currency)];
      const what = [
        was !== now && `amount from ${was} to ${now}`,
        ...(["category", "description"] as const).map(
          (k) =>
            !sameValue(k, item[k], after[k]) &&
            `${k} ${item[k] ? `from ${short(item[k])} ` : ""}to ${short(after[k]) || "nothing"}`,
        ),
      ].filter(Boolean);
      return `${verb("Change", "Changed")} expense ${nameExpense(item)}: ${what.join(", ")}`;
    }
    case "removeExpense":
      return `${verb("Remove", "Removed")} expense ${nameExpense(findExpense(plan, change.id).item)}`;
    case "restore":
      return verb("Put it back", "Put back the way it was");
  }
}

/** The plan after every change, and a line for each. Throws on the first that can't be made. */
export function replay(base: Plan, changes: Change[], currency: string, done = false) {
  const plan: Plan = structuredClone(base);
  const lines = changes.map((change) => {
    const line = describe(plan, change, currency, done);
    applyChange(plan, structuredClone(change));
    return line;
  });
  return { plan, lines };
}
