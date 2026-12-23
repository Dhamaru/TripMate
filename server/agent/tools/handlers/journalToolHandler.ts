// Journal Entry Handler - lets Atlas create a journal entry.
// Approved matrix (Phase 2A): trip-scoped => owner/editor; no tripId => personal journal for self only.

import type { ToolResult } from "../../types";
import { JournalEntryModel } from "@shared/schema";
import { requireTripAccessAsync } from "../rbac";

export async function journalToolHandler(args: {
  tripId?: string;
  title: string;
  content: string;
  dayIndex?: number;
  location?: string;
}, contextUserId?: string): Promise<ToolResult> {
  const start = Date.now();
  try {
    const userId = (contextUserId || "").trim();
    if (!userId) return { success: false, error: "Authenticated userId is required", durationMs: Date.now() - start };
    if (!args.title || !args.content) return { success: false, error: "title and content are required", durationMs: Date.now() - start };

    if (args.tripId) {
      const access = await requireTripAccessAsync(userId, args.tripId, "editor");
      if (!access) return { success: false, error: "Trip not found or access denied", durationMs: Date.now() - start };
    }

    const entry = await JournalEntryModel.create({
      userId,
      tripId: args.tripId,
      title: args.title,
      content: args.content,
      dayIndex: args.dayIndex,
      location: args.location,
    });

    return { success: true, data: { message: `Saved journal entry "${args.title}".`, id: entry._id }, durationMs: Date.now() - start };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to save journal entry", durationMs: Date.now() - start };
  }
}
