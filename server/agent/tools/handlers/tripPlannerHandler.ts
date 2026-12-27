// Trip Planner Handler - finalize itinerary (OWNER ONLY per approved matrix, Phase 2A)

import type { ToolResult } from "../../types";
import { TripModel } from "@shared/schema";
import { requireTripAccessAsync } from "../rbac";
import { editDay } from "../../tripChanges";

export async function tripPlannerHandler(
  args: {
    tripId: string;
    itinerary: any[];
  },
  contextUserId?: string,
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const tripId = (args.tripId || "").trim();
    const userId = (contextUserId || "").trim();
    const itinerary = args.itinerary;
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

    // A stop already on that day keeps its map pin, price and anything else left out.
    // New ones get theirs from the lookup getTrip starts.
    const planned = itinerary.map((day: any, i: number) => ({
      ...day,
      activities: editDay(
        doc.itinerary?.[day.dayIndex ?? i]?.activities || [],
        day.activities || [],
      ),
    }));

    const cleanedItinerary = planned.map((day: any, dIdx: number) => ({
      dayIndex: day.dayIndex ?? dIdx,
      day: day.day || dIdx + 1,
      activities: (day.activities || []).map((act: any, aIdx: number) => ({
        ...act,
        id: act.id || Math.random().toString(36).substring(7),
        time: act.time || `${String(8 + aIdx).padStart(2, "0")}:00 AM`,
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
