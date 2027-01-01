// Every trip change one question to Atlas asks for, kept together until Atlas has
// finished. Then the server decides: one small change is saved and can be undone,
// anything more waits behind a single confirm card. Until that point nothing is saved.

import { nanoid } from "nanoid";
import { TripModel } from "@shared/schema";
import { placeOn, type PlacesTrip } from "@shared/places";
import { FeasibilityModeler } from "../services/FeasibilityModeler";
import { socketService } from "../services/SocketService";
import { notifyTripParticipants } from "../notifications";
import { PendingAgentActionModel } from "../models/PendingAgentAction";
import logger from "../logger";
import { createPendingAction } from "./pendingActions";
import { requireTripAccessAsync } from "./tools/rbac";
import {
  ChangeError,
  editDay,
  editStop,
  findStop,
  fingerprint,
  hasPin,
  isReplacement,
  minutes,
  needsCard,
  planOf,
  replay,
  sameValue,
  undoFor,
  type Change,
  type Plan,
} from "./tripChanges";
import type { PendingConfirmation, ToolResult } from "./types";

/** The internal name a saved-up set of changes is stored under. Atlas has no such tool. */
export const APPLY_CHANGES = "apply_trip_changes";
const NOTHING_NEW =
  "It's already like that, or already in this set of changes. If they want something else, ask for the new value.";
const UNDO_FOR_MS = 60 * 60 * 1000;
// All map lookups of one call together. With the model's own 25 s after it, this has
// to stay under the 45 s the chat waits for a sign of life.
const PLACES_MS = 15_000;

export interface EditDeps {
  aiService?: {
    resolveCoordinates?: (
      name: string,
      destination?: any,
    ) => Promise<{ lat: number; lon: number } | null>;
  };
  TripModel?: any;
}

/** One change as Atlas sends it, already through the allowlist in toolSchemas.ts. */
export interface StopRequest {
  action: string;
  dayIndex?: number;
  toDayIndex?: number;
  activityId?: string;
  activity?: Record<string, any>;
  activities?: Record<string, any>[];
}

// Atlas's titles sometimes come back shouting ("SRI RUDRA BIRYANI PALACE") or with a
// stray full stop. A single word in capitals ("KFC") is a name, so it's left alone.
function tidyTitle(title: string): string {
  const trimmed = title.trim().replace(/[.\s]+$/, "");
  const shouting = /[A-Z]/.test(trimmed) && !/[a-z]/.test(trimmed) && trimmed.includes(" ");
  if (!shouting) return trimmed;
  return trimmed.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

/** What Atlas sent, the way the rest of the app writes it. */
function tidy(sent: Record<string, any> = {}): Record<string, any> {
  const stop = { ...sent };
  if (stop.title) stop.title = tidyTitle(stop.title);
  if (stop.placeName) stop.placeName = tidyTitle(stop.placeName);
  // The same ticket sent in both fields would count twice in the budget.
  if (stop.cost && stop.cost === stop.entryFee) stop.cost = 0;
  const at = /^\d{1,2}:\d{2}$/.test(String(stop.time ?? "")) ? minutes(stop.time) : null;
  if (at !== null && at < 1440) {
    const hour = Math.floor(at / 60);
    stop.time = `${hour % 12 || 12}:${String(at % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
  }
  return stop;
}

/** Only what's really different from the stop as it is. */
function onlyNew(stop: any, sent: Record<string, any> = {}) {
  const { id: _id, ...set } = tidy(sent);
  // Another place keeps nothing of the old one, so all of it counts.
  if (isReplacement(stop, set)) return set;
  // A new price goes in whichever of the two fields this stop already uses.
  for (const [a, b] of [
    ["cost", "entryFee"],
    ["entryFee", "cost"],
  ]) {
    if (set[a] != null && set[b] == null && !Number(stop[a]) && Number(stop[b])) {
      set[b] = set[a];
      delete set[a];
    }
  }
  return Object.fromEntries(Object.entries(set).filter(([k, v]) => !sameValue(k, stop[k], v)));
}

const newProblems = (before: Plan, after: Plan, trip: any) => {
  const check = (plan: Plan) =>
    new FeasibilityModeler().evaluatePlan(
      { itinerary: plan.itinerary, currency: trip.currency },
      { budget: trip.budget, travelStyle: trip.travelStyle },
    ).corrections;
  const already = new Set(check(before));
  return check(after).filter((c) => !already.has(c));
};

/** Saves the whole list in one write, or nothing. Throws ChangeError if it can't. */
async function save(userId: string, tripId: string, changes: Change[], Model: any) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const access = await requireTripAccessAsync(userId, tripId, "editor", Model);
    if (!access) throw new ChangeError("Trip not found or access denied");
    const { trip } = access;
    const before = planOf(trip);
    for (const day of before.itinerary) for (const s of day.activities ?? []) s.id ??= nanoid(8);
    const { plan, lines } = replay(before, changes, trip.currency || "INR", true);
    const set: Record<string, unknown> = {};
    for (const part of ["itinerary", "expenses"] as const) {
      if (JSON.stringify(plan[part]) !== JSON.stringify(before[part])) set[part] = plan[part];
    }
    // Only if nobody else saved since we read it: otherwise read it again and redo ours.
    const written = await Model.findOneAndUpdate(
      { _id: tripId, updatedAt: trip.updatedAt },
      { $set: set },
      { returnDocument: "after" },
    );
    if (!written) continue;
    // It's saved: a notification that fails doesn't make that untrue.
    await tell(written, userId, tripId, set).catch((err) =>
      logger.error("ATLAS_NOTIFY_FAILED", { tripId, error: String(err?.message ?? err) }),
    );
    return { lines, undo: undoFor(before, plan), warnings: newProblems(before, plan, trip) };
  }
  throw new ChangeError("Someone else kept changing this trip at the same moment. Try again.");
}

async function tell(written: any, actorId: string, tripId: string, set: Record<string, unknown>) {
  // The actor's own tab needs this too: Atlas made the change, not that screen.
  if (set.itinerary) {
    socketService.broadcastMutation(tripId, {
      actorId,
      type: "itinerary-updated",
      data: written.itinerary,
    });
    await notifyTripParticipants(written, actorId, {
      type: "itinerary-updated",
      title: "Itinerary updated",
      message: `Atlas updated the plan for your trip to ${written.destination}.`,
      link: `/app/trips/${tripId}?tab=itinerary`,
      tripId,
      groupKey: `itinerary-updated:${tripId}`,
    });
  }
  if (set.expenses) {
    socketService.broadcastMutation(tripId, {
      actorId,
      type: "expenses-updated",
      data: written.expenses,
    });
    await notifyTripParticipants(written, actorId, {
      type: "expense-updated",
      title: "Expenses updated",
      message: `Atlas updated the expenses for your trip to ${written.destination}.`,
      link: `/app/trips/${tripId}?tab=budget`,
      tripId,
      groupKey: `expense-updated:${tripId}`,
    });
  }
}

/** Runs a card the person confirmed, or their Undo. Role, owner and single use are checked first. */
export async function applyChanges(
  userId: string,
  tripId: string,
  changes: Change[],
  Model: any = TripModel,
): Promise<ToolResult> {
  try {
    const { lines, warnings } = await save(userId, tripId, changes, Model);
    return {
      success: true,
      data: {
        message: `${lines.join(". ")}.`,
        saved: lines,
        ...(warnings.length && { warnings }),
        mutations: [{ type: "itinerary_updated", tripId }],
      },
    };
  } catch (err) {
    if (!(err instanceof ChangeError)) throw err;
    return { success: false, error: `${err.message} Nothing was changed.` };
  }
}

/** For telling the same changes asked for again: something new gets another id each time. */
const asked = (changes: Change[]) =>
  JSON.stringify(
    changes.map((c) =>
      c.kind === "addStop"
        ? { ...c, stop: { ...c.stop, id: "" } }
        : c.kind === "addExpense"
          ? { ...c, expense: { ...c.expense, id: "", date: "" } }
          : c,
    ),
  );

/** Asked for twice, the older card stops working, or pressing both would do it twice. */
async function dropSame(userId: string, tripId: string, changes: Change[]) {
  const waiting = await PendingAgentActionModel.find({
    userId,
    tripId,
    toolName: APPLY_CHANGES,
    action: "save",
    status: "pending",
  }).lean();
  const same = waiting.filter((p) => asked((p.args as any).changes) === asked(changes));
  if (same.length)
    await PendingAgentActionModel.updateMany(
      { _id: { $in: same.map((p) => p._id) }, status: "pending" },
      { $set: { status: "rejected" } },
    );
}

export interface Settled {
  /** What was saved, and how to take it back. */
  undo?: PendingConfirmation;
  /** One card per trip, still waiting for the person. */
  cards: PendingConfirmation[];
  /** Why a change that needed no card couldn't be saved. */
  failed?: string;
  mutations: { type: "itinerary_updated"; tripId: string }[];
}

interface Batch {
  trip: any;
  base: Plan;
  changes: Change[];
}

export class TripEdits {
  private batches = new Map<string, Batch>();
  private queue: Promise<unknown> = Promise.resolve();
  /** Which of Atlas's tools these came from. */
  readonly tools = new Set<string>();

  constructor(
    private userId: string,
    private deps: EditDeps,
  ) {}

  get count() {
    let n = 0;
    for (const { changes } of this.batches.values()) n += changes.length;
    return n;
  }

  /** What's planned for a trip but not saved, so reading it again doesn't look like a failure. */
  waiting(tripId: string): string[] {
    const batch = this.batches.get(tripId);
    return batch ? replay(batch.base, batch.changes, batch.trip.currency || "INR").lines : [];
  }

  addStops(tripId: string, requests: StopRequest[]) {
    return this.add("modify_itinerary", tripId, async (batch) => {
      const missing: string[] = [];
      const until = Date.now() + PLACES_MS;
      const changes: Change[] = [];
      const problems: string[] = [];
      for (const [i, request] of requests.entries()) {
        try {
          // Each one is read against the trip as the ones before it leave it.
          const { plan } = replay(batch.base, [...batch.changes, ...changes], "");
          changes.push(await this.read(plan, request, batch.trip, missing, until));
        } catch (err) {
          if (!(err instanceof ChangeError)) throw err;
          problems.push(requests.length > 1 ? `Change ${i + 1}: ${err.message}` : err.message);
        }
      }
      if (problems.length) throw new ChangeError(problems.join(" "));
      return { changes, missing };
    });
  }

  addExpense(tripId: string, args: Record<string, any>) {
    return this.add("manage_expense", tripId, async (batch) => {
      const { action, expenseId } = args;
      const fields = Object.fromEntries(
        ["amount", "currency", "category", "description"].flatMap((k) =>
          args[k] === undefined ? [] : [[k, args[k]]],
        ),
      );
      let change: Change;
      if (action === "add") {
        if (!args.amount || !args.currency || !args.category) {
          throw new ChangeError("To add an expense: amount, currency and category. Ask for them.");
        }
        change = {
          kind: "addExpense",
          expense: { id: nanoid(), description: "", ...fields, date: new Date().toISOString() },
        };
      } else if (action === "remove") {
        change = { kind: "removeExpense", id: String(expenseId ?? "") };
      } else {
        const { plan } = replay(batch.base, batch.changes, "");
        const now = plan.expenses.find((e) => e.id === expenseId);
        const set = Object.fromEntries(
          Object.entries(fields).filter(([k, v]) => !sameValue(k, now?.[k], v)),
        );
        if (now && !Object.keys(set).length) {
          throw new ChangeError(NOTHING_NEW);
        }
        change = { kind: "editExpense", id: String(expenseId ?? ""), set };
      }
      return { changes: [change], missing: [] };
    });
  }

  /** One at a time: Atlas can ask for several in the same breath. */
  private add(
    tool: string,
    tripId: string,
    read: (batch: Batch) => Promise<{ changes: Change[]; missing: string[] }>,
  ): Promise<ToolResult> {
    const next = this.queue.then(async (): Promise<ToolResult> => {
      const Model = this.deps.TripModel || TripModel;
      let batch = this.batches.get(tripId);
      if (!batch) {
        const access = await requireTripAccessAsync(this.userId, tripId, "editor", Model);
        if (!access) {
          const looks = await requireTripAccessAsync(this.userId, tripId, "viewer", Model);
          return {
            success: false,
            error: looks
              ? "They are a viewer on this trip: they can look at it but not change it. Its owner can let them edit."
              : "Trip not found or access denied",
          };
        }
        batch = { trip: access.trip, base: planOf(access.trip), changes: [] };
      }
      try {
        const { changes, missing } = await read(batch);
        const all = merge(batch.changes, changes);
        const { plan, lines } = replay(batch.base, all, batch.trip.currency || "INR");
        this.batches.set(tripId, { ...batch, changes: all });
        this.tools.add(tool);
        const warnings = newProblems(batch.base, plan, batch.trip);
        return {
          success: true,
          data: {
            ...(needsCard(all, this.count - all.length)
              ? {
                  status: "NOT SAVED. The app will show one confirm button for all of these.",
                  waitingForConfirm: lines,
                }
              : {
                  status:
                    "Saved the moment you reply, with an Undo button. Say it is changed, not that it will be. Don't read the trip again.",
                  change: lines,
                }),
            ...(missing.length && { notFoundOnMap: missing }),
            ...(warnings.length && { warnings }),
          },
        };
      } catch (err) {
        if (!(err instanceof ChangeError)) throw err;
        return { success: false, error: `${err.message} Nothing was changed.` };
      }
    });
    this.queue = next.catch(() => {});
    return next;
  }

  private async read(
    plan: Plan,
    { action, dayIndex, toDayIndex, activityId, activity, activities }: StopRequest,
    trip: PlacesTrip,
    missing: string[],
    until: number,
  ): Promise<Change> {
    if (action === "fill_locations") {
      return this.pins(plan, dayIndex, trip, missing, until);
    }
    const cityOf = (i: number) => placeOn(trip, i).name;
    if (dayIndex === undefined) throw new ChangeError("Which day? dayIndex is missing.");
    const day = dayIndex;
    const stops = plan.itinerary[day]?.activities ?? [];
    if (!plan.itinerary[day]) {
      throw new ChangeError(
        `There is no Day ${day + 1}: the trip has ${plan.itinerary.length} days.`,
      );
    }

    if (action === "add_activity") {
      if (!activity?.title) throw new ChangeError("The new stop needs a name.");
      const stop = { ...tidy(activity), id: nanoid(8) };
      await this.pin(stop, cityOf(day), missing, until);
      return { kind: "addStop", day, stop };
    }
    if (action === "replace_day") {
      if (!activities) throw new ChangeError("Send the day's full list of stops.");
      const next = activities.map(tidy);
      if (next.some((s) => !s.title)) throw new ChangeError("Every stop needs a name.");
      const result = editDay(stops, next);
      for (const [i, stop] of result.entries()) {
        // A stop that's staying put keeps its pin: looking it up again could move it.
        if (hasPin(stop)) continue;
        await this.pin(stop, cityOf(day), missing, until);
        if (hasPin(stop)) Object.assign(next[i], { lat: stop.lat, lon: stop.lon });
      }
      const seen = fingerprint(stops);
      if (fingerprint(result) === seen) throw new ChangeError("That day is already like that.");
      return { kind: "replaceDay", day, stops: next, seen };
    }

    if (!activityId) throw new ChangeError("Which stop? activityId is missing.");
    const at = findStop(plan, day, activityId);
    const ref = at.item.id || at.item.title;
    if (action === "remove_activity") return { kind: "removeStop", day: at.day, ref };

    const set: Record<string, any> = onlyNew(at.item, activity);
    if (action === "move_activity") {
      if (toDayIndex === undefined) throw new ChangeError("Which day should it move to?");
      return {
        kind: "moveStop",
        day: at.day,
        ref,
        to: toDayIndex,
        ...(Object.keys(set).length && { set }),
      };
    }
    if (action !== "change_activity")
      throw new ChangeError("That isn't something to do to a stop.");
    if (!Object.keys(set).length) {
      throw new ChangeError(NOTHING_NEW);
    }
    const replace = isReplacement(at.item, set);
    if (replace || ["title", "placeName", "address", "location"].some((k) => k in set)) {
      const after = editStop(at.item, set);
      if (!hasPin(after)) {
        await this.pin(after, cityOf(at.day), missing, until);
        if (hasPin(after)) Object.assign(set, { lat: after.lat, lon: after.lon });
      }
    }
    return { kind: "editStop", day: at.day, ref, set, ...(replace && { replace }) };
  }

  private async pins(
    plan: Plan,
    dayIndex: number | undefined,
    trip: PlacesTrip,
    missing: string[],
    until: number,
  ): Promise<Change> {
    const without = plan.itinerary.flatMap(({ activities = [] }, day) =>
      dayIndex === undefined || dayIndex === day
        ? activities.filter((s) => s.title && !hasPin(s)).map((stop) => ({ day, stop }))
        : [],
    );
    if (!without.length) throw new ChangeError("Every stop there already has a map location.");
    const found: { day: number; ref: string; lat: number; lon: number }[] = [];
    // ponytail: four at a time; the lookup service sets the real pace.
    for (let i = 0; i < without.length; i += 4) {
      await Promise.all(
        without.slice(i, i + 4).map(async ({ day, stop }) => {
          const copy: Record<string, any> = { ...stop };
          await this.pin(copy, placeOn(trip, day).name, missing, until);
          if (hasPin(copy)) {
            found.push({ day, ref: stop.id || stop.title, lat: copy.lat, lon: copy.lon });
          }
        }),
      );
    }
    if (!found.length) {
      throw new ChangeError(`No map location was found for: ${missing.join(", ")}.`);
    }
    return { kind: "pinStops", pins: found };
  }

  /** Looks the place up. A stop that can't be found gets no pin, and is named in `missing`. */
  private async pin(stop: any, destination: string, missing: string[], until: number) {
    const lookUp = this.deps.aiService?.resolveCoordinates;
    const left = until - Date.now();
    const at =
      lookUp && left > 0
        ? await Promise.race([
            lookUp.call(this.deps.aiService, stop.placeName || stop.title, destination),
            new Promise<null>((done) => setTimeout(() => done(null), left).unref()),
          ]).catch(() => null)
        : null;
    if (Number.isFinite(at?.lat) && Number.isFinite(at?.lon)) {
      Object.assign(stop, { lat: at!.lat, lon: at!.lon });
    } else missing.push(stop.title);
  }

  /** Saves, or asks. `cardOnly`: Atlas stopped halfway, so don't save on its word. */
  async settle({ otherCards = 0, cardOnly = false } = {}): Promise<Settled> {
    await this.queue;
    const settled: Settled = { cards: [], mutations: [] };
    const ask = cardOnly || otherCards > 0 || this.batches.size > 1;
    for (const [tripId, { trip, base, changes }] of this.batches) {
      const place = short(trip.destination) || "this";
      if (ask || needsCard(changes)) {
        const { lines } = replay(base, changes, trip.currency || "INR");
        const summary =
          lines.length > 1
            ? `Make these ${lines.length} changes to your ${place} trip?`
            : `${lines[0]}, on your ${place} trip?`;
        await dropSame(this.userId, tripId, changes);
        const { id, expiresAt } = await createPendingAction({
          userId: this.userId,
          tripId,
          toolName: APPLY_CHANGES,
          action: "save",
          args: { action: "save", changes },
          summary,
        });
        settled.cards.push({
          id,
          toolName: APPLY_CHANGES,
          summary,
          expiresAt,
          ...(lines.length > 1 && { lines }),
        });
        continue;
      }
      try {
        const Model = this.deps.TripModel || TripModel;
        const { lines, undo } = await save(this.userId, tripId, changes, Model);
        settled.mutations.push({ type: "itinerary_updated", tripId });
        // It's saved: without its Undo it still isn't an error.
        const card = await createPendingAction({
          userId: this.userId,
          tripId,
          toolName: APPLY_CHANGES,
          action: "undo",
          args: { action: "undo", changes: [undo] },
          summary: lines[0],
          ttlMs: UNDO_FOR_MS,
        }).catch((err) => void logger.warn("ATLAS_UNDO_FAILED", { error: String(err) }));
        if (card)
          settled.undo = {
            id: card.id,
            toolName: APPLY_CHANGES,
            summary: lines[0],
            expiresAt: card.expiresAt,
          };
      } catch (err) {
        if (!(err instanceof ChangeError)) throw err;
        settled.failed = `That wasn't saved. ${err.message}`;
      }
    }
    this.batches.clear();
    return settled;
  }
}

const short = (destination: unknown) =>
  String(destination ?? "")
    .split(",")[0]
    .trim();

/** The same thing asked for twice is one change, and so are two edits of one stop. */
function merge(have: Change[], more: Change[]): Change[] {
  const all = have.map((c) => ({ ...c }));
  for (const change of more) {
    if (all.some((c) => JSON.stringify(c) === JSON.stringify(change))) continue;
    const last = all.at(-1);
    if (
      change.kind === "editStop" &&
      last?.kind === "editStop" &&
      last.ref === change.ref &&
      last.day === change.day &&
      !change.replace
    ) {
      last.set = { ...last.set, ...change.set };
    } else all.push(change);
  }
  return all;
}
