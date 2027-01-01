// Packing List Handler - Gemini sub-call for structured categories
// Approved matrix (Phase 2A): save to trip requires owner/editor.

import type { ToolResult } from "../../types";
import OpenAI from "openai";
import { PackingListModel } from "@shared/schema";
import { socketService } from "../../../services/SocketService";
import { requireTripAccessAsync } from "../rbac";
import { isQuotaError } from "../../../services/agents/utils";
import { throwIfCancelled } from "../../../services/untilCancelled";
import { oneAtATime } from "./packingListToolHandler";

export async function packingHandler(
  args: {
    destination: string;
    days: number;
    travelStyle: string;
    weatherContext?: string;
    activities?: string[];
    tripId?: string;
  },
  deps: { openai: OpenAI | null },
  contextUserId?: string,
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const { tripId } = args;
    const userId = (contextUserId || "").trim();
    if (!deps.openai) {
      return {
        success: false,
        error: "AI provider not configured (GEMINI_API_KEY missing)",
        durationMs: Date.now() - start,
      };
    }

    const packingPrompt = `Generate a packing list for a ${args.days}-day ${args.travelStyle} trip to ${args.destination}.
${args.weatherContext ? `Weather forecast: ${args.weatherContext}` : ""}
${args.activities?.length ? `Planned activities: ${args.activities.join(", ")}` : ""}

Return ONLY a JSON object with category keys and string array values. Categories must include: "clothing", "toiletries", "electronics", "documents", "miscellaneous". Add extra categories if the trip type demands it (e.g., "hiking_gear", "beach_essentials").

Example format:
{
  "clothing": ["2 t-shirts", "1 jacket"],
  "toiletries": ["toothbrush", "sunscreen"],
  "electronics": ["phone charger"],
  "documents": ["passport", "travel insurance"],
  "miscellaneous": ["day backpack"]
}`;

    const response = await deps.openai.chat.completions.create({
      model: "gemini-3.6-flash",
      messages: [
        {
          role: "system",
          content: "You are a packing expert. Output ONLY valid JSON. No prose, no markdown.",
        },
        { role: "user", content: packingPrompt },
      ],
      temperature: 0.4,
      max_tokens: 4096, // thinking counts too: 1024 cut the list off
    });

    const text = response.choices[0]?.message?.content?.trim() || "{}";
    let categories: Record<string, string[]> = {};
    try {
      const cleaned = text
        .replace(/^```json\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();
      categories = JSON.parse(cleaned);
    } catch {
      return {
        success: false,
        error: "AI returned invalid JSON for packing list",
        durationMs: Date.now() - start,
      };
    }

    const items = Object.entries(categories).flatMap(([category, arr]) =>
      (Array.isArray(arr) ? arr : []).map((name) => ({
        name: String(name),
        quantity: 1,
        packed: false,
        category,
      })),
    );

    throwIfCancelled(); // nobody is waiting for it any more
    let saved = false;
    let addedCount = 0;
    if (tripId && userId && items.length > 0) {
      const access = await requireTripAccessAsync(userId, tripId, "editor");
      if (access)
        await oneAtATime(async () => {
          let list = await PackingListModel.findOne({ tripId }).sort({ createdAt: -1 });
          if (!list) {
            list = new PackingListModel({
              userId: String(access.trip.userId),
              tripId,
              name: "Packing List",
              items: [],
            });
          }
          const existing = new Set(list.items.map((it: any) => it.name?.toLowerCase()));
          const added = items.filter((it) => !existing.has(it.name.toLowerCase()));
          list.items.push(...(added as any));
          await list.save();
          saved = true;
          addedCount = added.length;
          socketService.broadcastMutation(String(tripId), {
            type: "packing-updated",
            data: list,
            actorId: String(userId),
          });
        });
      // if no access, do not save; still return generated list
    }

    return {
      success: true,
      data: {
        categories,
        saved,
        message: saved
          ? addedCount > 0
            ? `Added ${addedCount} new item${addedCount === 1 ? "" : "s"} to this trip's packing list.`
            : "This trip's packing list already covers all the suggested items."
          : "Here's the packing list (not saved - open the trip's packing page to add items).",
        mutations: saved && tripId ? [{ type: "packing_list_updated", tripId }] : undefined,
      },
      durationMs: Date.now() - start,
    };
  } catch (err: any) {
    if (isQuotaError(err)) throw err;
    return {
      success: false,
      error: err.message || "Packing list generation failed",
      durationMs: Date.now() - start,
    };
  }
}
