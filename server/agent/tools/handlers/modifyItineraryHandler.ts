// Modify Itinerary Handler — Surgical edits to trip itinerary
// Supports: replace_day, add_activity, remove_activity, swap_activities, move_activity

import type { ToolResult } from "../../types";
import { TripModel } from "@shared/schema";
import { nanoid } from "nanoid";
import { FeasibilityModeler } from "../../../services/FeasibilityModeler";
import { socketService } from "../../../services/SocketService";
import { notifyTripParticipants } from "../../../notifications";
import { requireTripAccessAsync } from "../rbac";

// Atlas's own tool-call arguments sometimes come back shouting-case
// ("SRI RUDRA BIRYANI PALACE") or with stray trailing punctuation ("The
// Brewery."), live-reported. Only intervenes on a title with ZERO
// lowercase letters (i.e. actually all-caps, not just capitalized words)
// and at least 2 words, so a short real acronym ("KFC") isn't mangled
// into "Kfc" — the reported bug was always a multi-word phrase.
function normalizeActivityTitle(title: string): string {
  if (!title) return title;
  const trimmed = String(title)
    .trim()
    .replace(/[.\s]+$/, "");
  const isShouting = /[A-Z]/.test(trimmed) && !/[a-z]/.test(trimmed) && trimmed.includes(" ");
  if (!isShouting) return trimmed;
  return trimmed.replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

// Was called as resolveCoordinates(act.address) — but resolveCoordinates
// takes (name, destination), two required params. address ended up
// bound to `name` and `destination` was simply undefined, so the actual
// upstream search became "<address>, undefined" — a large share of why
// Atlas-added/edited activities never got coordinates and lost their
// View-on-map icon entirely (live-reported). Fixed call sites pass the
// activity's own title/placeName as the name (matches the exact pattern
// AiUtilitiesService's other real caller of this method already uses)
// and the trip's real destination.
async function tryResolveCoords(act: any, destination: string, aiService?: any): Promise<void> {
  // Guard on both latitude/longitude field spellings — act.lat/act.lon is
  // the app's canonical name (ActivityFormDialog, TripMap, AI-generated
  // activities all use it). Only checking .latitude meant an activity that already had
  // real .lat/.lon (just not .latitude) got needlessly re-geocoded on every
  // edit — harmless to the data (both field pairs end up populated) but a
  // wasted geocode call each time (code-review finding, 2026-09-03).
  if (act.latitude || act.lat || !aiService?.resolveCoordinates) return;
  const name = act.placeName || act.title;
  if (!name) return;
  try {
    const coords = await aiService.resolveCoordinates(name, destination);
    if (coords) {
      act.lat = coords.lat;
      act.lon = coords.lon;
    }
  } catch {
    // best-effort — an activity with no coordinates just doesn't get a
    // View-on-map icon, it's not fatal to the edit itself
  }
}

/** Atlas's own values, the way the rest of the app writes them. Changes the object it's given. */
function tidy(act: any) {
  // The map reads lat/lon first, so a new place under Atlas's names left the old pin where it was.
  for (const [theirs, ours] of [
    ["latitude", "lat"],
    ["longitude", "lon"],
  ]) {
    if (act[theirs] == null) continue;
    act[ours] ??= act[theirs];
    delete act[theirs];
  }
  if (act.title) act.title = normalizeActivityTitle(act.title);
  if (act.placeName) act.placeName = normalizeActivityTitle(act.placeName);
  // The same ticket sent in both fields would count twice in the budget.
  if (act.cost && act.cost === act.entryFee) act.cost = 0;
  const time = String(act.time ?? "").match(/^(\d{1,2}):(\d{2})$/);
  if (time && Number(time[1]) < 24) {
    const hour = Number(time[1]);
    act.time = `${hour % 12 || 12}:${time[2]} ${hour < 12 ? "AM" : "PM"}`;
  }
}

const nameOf = (a: any) =>
  String(a?.title ?? "")
    .trim()
    .toLowerCase();

const hasPlace = (a: any) => (a?.lat ?? a?.latitude) != null;

/** A stop with Atlas's changes on it. What Atlas leaves out stays as it was, except when
 * it puts another place there: that must not keep the old one's price, address or map pin. */
export function editStop(stop: any, changes: any) {
  const [was, now] = [nameOf(stop), nameOf(changes)];
  const elsewhere = now && !was.includes(now) && !now.includes(was);
  const kept = elsewhere ? { time: stop.time, duration_minutes: stop.duration_minutes } : stop;
  return { ...kept, ...changes, id: stop.id };
}

/** The new list for a day, each stop that was already there keeping what Atlas left out. */
export function editDay(stops: any[], next: any[]) {
  return next.map((act) => {
    const stop =
      stops.find((s) => act.id && s.id === act.id) ??
      stops.find((s) => nameOf(act) && nameOf(s) === nameOf(act));
    return stop ? editStop(stop, act) : { id: nanoid(8), ...act };
  });
}

export async function modifyItineraryHandler(
  args: {
    tripId: string;
    action:
      "replace_day" | "add_activity" | "remove_activity" | "swap_activities" | "move_activity";
    dayIndex: number;
    toDayIndex?: number;
    activityId?: string;
    activity?: any;
    activities?: any[];
  },
  contextUserId?: string,
  /** dryRun: check the edit and stop before saving it. */
  deps?: { aiService?: any; TripModel?: any; dryRun?: boolean },
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const tripId = (args.tripId || "").trim();
    const userId = (contextUserId || "").trim();

    if (!tripId || !userId) {
      return {
        success: false,
        error: "tripId and authenticated userId are required",
        durationMs: Date.now() - start,
      };
    }

    const Model = deps?.TripModel || TripModel;
    // Phase 2A: shared RBAC helper (minRole editor). Supports injected model for tests.
    const access = await requireTripAccessAsync(userId, tripId, "editor", Model);
    if (!access) {
      return {
        success: false,
        error: "Trip not found or access denied",
        durationMs: Date.now() - start,
      };
    }
    const doc = access.trip as any;
    const accessFilter = { _id: tripId };

    const lastUpdatedAt = doc.updatedAt;
    const itinerary = JSON.parse(JSON.stringify(doc.itinerary || []));
    const dayIndex = args.dayIndex;

    if (dayIndex < 0 || dayIndex >= itinerary.length) {
      return {
        success: false,
        error: `Invalid dayIndex: ${dayIndex}. Trip has ${itinerary.length} days.`,
        durationMs: Date.now() - start,
      };
    }

    let message = "";
    const modeler = new FeasibilityModeler();

    switch (args.action) {
      case "replace_day": {
        if (!args.activities) {
          return {
            success: false,
            error: "activities array required for replace_day",
            durationMs: Date.now() - start,
          };
        }

        // Try to resolve coordinates for activities that lack them
        const stops = itinerary[dayIndex].activities || [];
        for (const act of args.activities) {
          tidy(act);
          // A stop that's staying put keeps its pin; looking it up again could move it.
          if (!hasPlace(editDay(stops, [act])[0]))
            await tryResolveCoords(act, doc.destination, deps?.aiService);
        }

        itinerary[dayIndex].activities = editDay(stops, args.activities);
        message = `Day ${dayIndex + 1} changed.`;
        break;
      }

      case "add_activity": {
        if (!args.activity) {
          return {
            success: false,
            error: "activity object required for add_activity",
            durationMs: Date.now() - start,
          };
        }

        const act = { ...args.activity };
        await tryResolveCoords(act, doc.destination, deps?.aiService);
        tidy(act);

        const newActivity = {
          id: act.id || nanoid(8),
          ...act,
        };
        itinerary[dayIndex].activities.push(newActivity);
        message = `Added activity "${newActivity.title}" to Day ${dayIndex + 1}.`;
        break;
      }
      // ... [keeping existing remove/swap logic]
      case "remove_activity": {
        if (!args.activityId) {
          return {
            success: false,
            error: "activityId required for remove_activity",
            durationMs: Date.now() - start,
          };
        }
        const initialCount = itinerary[dayIndex].activities.length;
        const removed = itinerary[dayIndex].activities.find(
          (a: any) => a.id === args.activityId || a.title === args.activityId,
        );
        itinerary[dayIndex].activities = itinerary[dayIndex].activities.filter(
          (a: any) => a.id !== args.activityId && a.title !== args.activityId,
        );
        if (itinerary[dayIndex].activities.length === initialCount) {
          return {
            success: false,
            error: `Activity with ID/Title "${args.activityId}" not found on Day ${dayIndex + 1}`,
            durationMs: Date.now() - start,
          };
        }
        message = `Removed "${removed.title}" from Day ${dayIndex + 1}.`;
        break;
      }

      case "swap_activities": {
        if (!args.activityId || !args.activity) {
          return {
            success: false,
            error: "activityId and new activity object required for swap_activities",
            durationMs: Date.now() - start,
          };
        }
        const idx = itinerary[dayIndex].activities.findIndex(
          (a: any) => a.id === args.activityId || a.title === args.activityId,
        );
        if (idx === -1) {
          return {
            success: false,
            error: `Activity "${args.activityId}" not found on Day ${dayIndex + 1}`,
            durationMs: Date.now() - start,
          };
        }

        // Not a copy: a place looked up in the dry run is kept for the real one.
        const act = args.activity;
        const stop = itinerary[dayIndex].activities[idx];
        tidy(act);
        if (!hasPlace(editStop(stop, act)))
          await tryResolveCoords(act, doc.destination, deps?.aiService);

        itinerary[dayIndex].activities[idx] = editStop(stop, act);
        message = `Changed "${itinerary[dayIndex].activities[idx].title}" on Day ${dayIndex + 1}.`;
        break;
      }

      case "move_activity": {
        const to = args.toDayIndex;
        const from = itinerary[dayIndex].activities;
        const stop = from.find((a: any) => a.id === args.activityId || a.title === args.activityId);
        const problem = !stop
          ? `Activity "${args.activityId}" not found on Day ${dayIndex + 1}`
          : to === undefined || to === dayIndex || !itinerary[to]
            ? `toDayIndex must be another day of this trip, which has ${itinerary.length} days`
            : "";
        if (problem || to === undefined)
          return { success: false, error: problem, durationMs: Date.now() - start };
        if (args.activity) tidy(args.activity);
        itinerary[dayIndex].activities = from.filter((a: any) => a !== stop);
        (itinerary[to].activities ??= []).push(
          args.activity ? editStop(stop, args.activity) : stop,
        );
        message = `Moved "${stop.title}" from Day ${dayIndex + 1} to Day ${to + 1}.`;
        break;
      }

      default:
        return {
          success: false,
          error: `Unknown action: ${args.action}`,
          durationMs: Date.now() - start,
        };
    }

    // Auto-sort by time
    itinerary[args.action === "move_activity" ? args.toDayIndex! : dayIndex].activities.sort(
      (a: any, b: any) => {
        const parseTime = (t?: string): number => {
          if (!t) return 24 * 60; // no time set: after the stops that have one
          const match = t.match(/(\d+):(\d+)\s*(AM|PM)?/i);
          if (!match) return 0;
          let h = parseInt(match[1], 10);
          const m = parseInt(match[2], 10);
          if (match[3]?.toUpperCase() === "PM" && h !== 12) h += 12;
          if (match[3]?.toUpperCase() === "AM" && h === 12) h = 0;
          return h * 60 + m;
        };
        return parseTime(a.time) - parseTime(b.time);
      },
    );

    // FEASIBILITY CHECK
    const evaluation = modeler.evaluatePlan(
      { itinerary, currency: doc.currency },
      { budget: doc.budget, travelStyle: doc.travelStyle },
    );

    if (!evaluation.isFeasible) {
      return {
        success: false,
        error: "Proposed itinerary change is physically or logistically infeasible.",
        data: {
          corrections: evaluation.corrections,
          feasibilityScore: evaluation.feasibilityScore,
        },
        durationMs: Date.now() - start,
      };
    }

    if (deps?.dryRun) return { success: true, data: {}, durationMs: Date.now() - start };

    // Optimistic concurrency: only write if nobody else touched this trip
    // since we read it (the feasibility check above needs the full,
    // pre-write itinerary state, so this can't be a pure atomic op).
    const written = await Model.findOneAndUpdate(
      { ...accessFilter, updatedAt: lastUpdatedAt },
      { $set: { itinerary } },
      { returnDocument: "after" },
    );
    if (!written) {
      return {
        success: false,
        error: "Trip was modified by someone else at the same time. Please retry.",
        durationMs: Date.now() - start,
      };
    }

    // No excludeUserId — unlike a REST-form edit (where the actor's own
    // screen already updated locally from the response), Atlas executes
    // this ON BEHALF of the user in their own open tab, which is exactly
    // the tab that needs to hear about its own change. Excluding the
    // actor meant the one person guaranteed to be looking at this trip
    // right now never got the live update, and had to reload to see
    // what Atlas just did — live-reported.
    socketService.broadcastMutation(tripId, {
      // Lets the actor's own tab say "Atlas updated…" instead of "a collaborator".
      actorId: userId,
      type: "itinerary-updated",
      data: written.itinerary,
    });
    await notifyTripParticipants(written, userId, {
      type: "itinerary-updated",
      title: "Itinerary updated",
      message: `Atlas updated the plan for your trip to ${written.destination}.`,
      link: `/app/trips/${tripId}?tab=itinerary`,
      tripId,
      groupKey: `itinerary-updated:${tripId}`,
    });

    return {
      success: true,
      data: {
        message,
        dayIndex,
        activities: itinerary[dayIndex].activities,
        feasibilityScore: evaluation.feasibilityScore,
        warnings: evaluation.corrections.filter(
          (c) => !c.includes("impossible") && !c.includes("Conflict"),
        ),
        mutations: [{ type: "itinerary_updated", tripId, dayIndex }],
      },
      durationMs: Date.now() - start,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Itinerary modification failed",
      durationMs: Date.now() - start,
    };
  }
}
