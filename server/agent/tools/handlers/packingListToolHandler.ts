// Packing List Handler - manage items on a trip's packing list.
// Approved matrix (Phase 2A): owner/editor only when tripId is provided; personal list (no tripId) is self-only.

import type { ToolResult } from "../../types";
import { PackingListModel } from "@shared/schema";
import { socketService } from "../../../services/SocketService";
import { requireTripAccessAsync } from "../rbac";

// ponytail: one at a time in this process. With several servers, a unique index on tripId instead.
let queue: Promise<unknown> = Promise.resolve();

/** Atlas can add several things in the same breath: each has to see the list the last one made. */
export function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

export const packingListToolHandler = (...call: Parameters<typeof changeList>) =>
  oneAtATime(() => changeList(...call));

async function changeList(
  args: {
    tripId?: string;
    action: "add_item" | "remove_item" | "toggle_packed" | "list";
    itemName?: string;
    itemId?: string;
    quantity?: number;
  },
  contextUserId?: string,
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const userId = (contextUserId || "").trim();
    if (!userId)
      return {
        success: false,
        error: "Authenticated userId is required",
        durationMs: Date.now() - start,
      };

    let listOwnerId = userId;
    if (args.tripId) {
      const access = await requireTripAccessAsync(userId, args.tripId, "editor");
      if (!access)
        return {
          success: false,
          error: "Trip not found or access denied",
          durationMs: Date.now() - start,
        };
      listOwnerId = String(access.trip.userId);
    }

    const query: Record<string, unknown> = args.tripId ? { tripId: args.tripId } : { userId };
    let list = await PackingListModel.findOne(query).sort({ createdAt: -1 });
    if (!list) {
      if (args.action !== "add_item") {
        return {
          success: false,
          error: "No packing list found for this trip yet.",
          durationMs: Date.now() - start,
        };
      }
      list = new PackingListModel({
        userId: listOwnerId,
        tripId: args.tripId,
        name: "Packing List",
        items: [],
      });
    }

    if (args.action === "list")
      return { success: true, data: { items: list.items }, durationMs: Date.now() - start };

    if (args.action === "add_item") {
      if (!args.itemName)
        return {
          success: false,
          error: "itemName is required to add an item",
          durationMs: Date.now() - start,
        };
      list.items.push({
        name: args.itemName,
        quantity: args.quantity && args.quantity > 0 ? args.quantity : 1,
        packed: false,
      } as any);
      await list.save();
      if (list.tripId)
        socketService.broadcastMutation(String(list.tripId), {
          type: "packing-updated",
          data: list,
          actorId: String(userId),
        });
      return {
        success: true,
        data: { message: `Added "${args.itemName}" to your packing list.`, items: list.items },
        durationMs: Date.now() - start,
      };
    }

    const idx = args.itemId
      ? list.items.findIndex((it: any) => String(it._id || it.id) === args.itemId)
      : list.items.findIndex(
          (it: any) => it.name?.toLowerCase() === (args.itemName || "").toLowerCase(),
        );
    if (idx === -1)
      return {
        success: false,
        error: `Item "${args.itemName || args.itemId}" not found on the packing list.`,
        durationMs: Date.now() - start,
      };

    if (args.action === "toggle_packed") {
      (list.items[idx] as any).packed = !(list.items[idx] as any).packed;
      await list.save();
      if (list.tripId)
        socketService.broadcastMutation(String(list.tripId), {
          type: "packing-updated",
          data: list,
          actorId: String(userId),
        });
      return {
        success: true,
        data: {
          message: `Marked "${list.items[idx].name}" as ${(list.items[idx] as any).packed ? "packed" : "not packed"}.`,
        },
        durationMs: Date.now() - start,
      };
    }

    if (args.action === "remove_item") {
      const removed = list.items[idx].name;
      list.items.splice(idx, 1);
      await list.save();
      if (list.tripId)
        socketService.broadcastMutation(String(list.tripId), {
          type: "packing-updated",
          data: list,
          actorId: String(userId),
        });
      return {
        success: true,
        data: { message: `Removed "${removed}" from your packing list.` },
        durationMs: Date.now() - start,
      };
    }

    return {
      success: false,
      error: `Unknown action: ${args.action}`,
      durationMs: Date.now() - start,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Packing list operation failed",
      durationMs: Date.now() - start,
    };
  }
}
