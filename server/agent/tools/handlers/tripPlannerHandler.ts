// Trip Planner Handler - finalize itinerary (OWNER ONLY per approved matrix, Phase 2A)

import type { ToolResult } from "../../types";
import { TripModel } from "@shared/schema";
import { requireTripAccessAsync } from "../rbac";
import crypto from "crypto";
import { editDay, money } from "../../tripChanges";

/** Which day of the trip this is, from 0. The model numbers them from 1, or not at all. */
const placeOf = (day: any, i: number): number => day?.dayIndex ?? (day?.day ? day.day - 1 : i);

/** Why this plan can't replace the trip's: days it leaves out would be lost. "" when it can. */
export function wrongDays(trip: any, itinerary: unknown): string {
  const sent = Array.isArray(itinerary) ? itinerary : [];
  const has = Math.max(Number(trip.days) || 0, trip.itinerary?.length ?? 0);
  const at = new Set(sent.map(placeOf));
  const everyDayOnce = at.size === sent.length && sent.every((_, i) => at.has(i));
  if (everyDayOnce && (!has || sent.length === has)) return "";
  if (sent.length > has)
    return `The trip has ${has} days and this plan has ${sent.length}. Nothing was changed. The person can add days on the trip page first.`;
  return `The trip has ${has} days and this plan has ${sent.length}. Nothing was changed. To change some of the days, use modify_itinerary. To replace the whole plan, send every day once.`;
}

const nameOf = (stop: any) =>
  String(stop?.title ?? "")
    .trim()
    .toLowerCase();

/** The stops of each new day. One that was already in the plan, on that day or moved from
 * another, keeps its map pin, price, notes and anything else left out. */
function mergeDays(trip: any, next: any[]): any[][] {
  const days: any[] = trip?.itinerary ?? [];
  const stays = (stop: any, at: number) =>
    next.some(
      (day, i) =>
        placeOf(day, i) === at &&
        (day?.activities ?? []).some(
          (s: any) => (s.id && s.id === stop.id) || nameOf(s) === nameOf(stop),
        ),
    );
  const moved = days.flatMap((day, at) =>
    (day?.activities ?? []).filter((stop: any) => nameOf(stop) && !stays(stop, at)),
  );
  return next.map((day, i) => {
    const own = [...(days[placeOf(day, i)]?.activities ?? [])];
    return (day?.activities ?? []).map((stop: any) => {
      const [merged] = editDay([...own, ...moved], [stop]);
      // Each old stop is used once: two dinners are two stops.
      for (const list of [own, moved]) {
        const taken = list.findIndex((s) => s.id && s.id === merged.id);
        if (taken >= 0) list.splice(taken, 1);
      }
      return merged;
    });
  });
}

/** What a new plan takes away from the trip's: stops, and prices people have seen. */
export function planLosses(trip: any, itinerary: unknown): { gone: string[]; prices: string[] } {
  const days: any[] = trip?.itinerary ?? [];
  const next: any[] = Array.isArray(itinerary) ? itinerary : [];
  const left = next.flatMap((day) => (day?.activities ?? []).map(nameOf));
  const gone = days
    .flatMap((day) => day?.activities ?? [])
    .filter((stop: any) => {
      const at = left.indexOf(nameOf(stop));
      if (at >= 0) left.splice(at, 1);
      return at < 0 && nameOf(stop);
    })
    .map((stop: any) => String(stop.title).trim());
  const old = days.flatMap((day) => day?.activities ?? []);
  const prices = mergeDays(trip, next)
    .flat()
    .flatMap((stop: any) => {
      const was = old.find((s) => s.id && s.id === stop.id);
      const price = (amount: unknown) => (amount == null ? "none" : money(amount, trip.currency));
      return ["cost", "entryFee"]
        .filter((k) => was && (was[k] ?? null) !== (stop[k] ?? null))
        .map(
          (k) =>
            `${was.title}${k === "entryFee" ? " ticket" : ""} from ${price(was[k])} to ${price(stop[k])}`,
        );
    });
  return { gone, prices };
}

/** The plan a card was made for. Map pins and photos are filled in later, so they don't count. */
export const planMark = (trip: any): string =>
  crypto
    .createHash("sha256")
    .update(
      JSON.stringify(
        (trip?.itinerary ?? []).map((day: any) =>
          (day?.activities ?? []).map((s: any) => [s.title, s.time, s.cost, s.entryFee, s.notes]),
        ),
      ),
    )
    .digest("hex");

export async function tripPlannerHandler(
  args: {
    tripId: string;
    itinerary: any[];
    /** planMark() of the trip when the card was shown. */
    basedOn?: string;
  },
  contextUserId?: string,
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const tripId = (args.tripId || "").trim();
    const userId = (contextUserId || "").trim();
    const itinerary = args.itinerary
      ?.map((day, i) => ({ ...day, dayIndex: placeOf(day, i) }))
      .sort((a, b) => a.dayIndex - b.dayIndex);
    if (!tripId || !userId || !itinerary) {
      return {
        success: false,
        error: "tripId, authenticated userId, and itinerary are required",
        durationMs: Date.now() - start,
      };
    }

    const access = await requireTripAccessAsync(userId, tripId, "owner");
    if (!access)
      return {
        success: false,
        error: "Trip not found or access denied (owner only)",
        durationMs: Date.now() - start,
      };
    const doc = access.trip as any;
    // Asked again here: the trip may have changed since the card was shown.
    const refused = wrongDays(doc, itinerary);
    if (refused) return { success: false, error: refused, durationMs: Date.now() - start };
    if (args.basedOn && args.basedOn !== planMark(doc))
      return {
        success: false,
        error: "The plan has changed since Atlas suggested this. Ask Atlas again.",
        durationMs: Date.now() - start,
      };

    // New stops get their map pin from the lookup getTrip starts.
    const stops = mergeDays(doc, itinerary);
    const planned = itinerary.map((day: any, i: number) => ({ ...day, activities: stops[i] }));

    const cleanedItinerary = planned.map((day: any, dIdx: number) => ({
      dayIndex: day.dayIndex ?? dIdx,
      day: day.day || dIdx + 1,
      activities: (day.activities || []).map((act: any) => ({
        ...act,
        id: act.id || Math.random().toString(36).substring(7),
        time: act.time || "",
        title: act.title || "Activity",
        location: act.location || "",
        notes: act.notes || "",
      })),
    }));

    doc.itinerary = cleanedItinerary;
    doc.status = "planning";
    doc.coordsBackfillActivityCount = 0;
    doc.markModified("itinerary");
    await doc.save();

    return {
      success: true,
      data: {
        message: "Trip itinerary finalized and saved successfully.",
        tripId,
        daysCount: cleanedItinerary.length,
      },
      durationMs: Date.now() - start,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Trip finalization failed",
      durationMs: Date.now() - start,
    };
  }
}
