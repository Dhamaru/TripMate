// Expense Handler - lets Atlas add, change or remove trip expenses.
// Owner/editor only; update and remove are confirmation-gated in the executor.

import type { ToolResult } from "../../types";
import { TripModel } from "@shared/schema";
import { nanoid } from "nanoid";
import { socketService } from "../../../services/SocketService";
import { notifyTripParticipants } from "../../../notifications";
import { requireTripAccessAsync } from "../rbac";

export async function expenseToolHandler(
  args: {
    tripId: string;
    action: "add" | "update" | "remove";
    amount?: number;
    currency?: string;
    category?: string;
    description?: string;
    expenseId?: string;
  },
  contextUserId?: string,
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const userId = (contextUserId || "").trim();
    const tripId = (args.tripId || "").trim();
    if (!userId || !tripId)
      return {
        success: false,
        error: "tripId and authenticated userId are required",
        durationMs: Date.now() - start,
      };

    const access = await requireTripAccessAsync(userId, tripId, "editor");
    if (!access)
      return {
        success: false,
        error: "Trip not found or access denied",
        durationMs: Date.now() - start,
      };

    if (args.action === "add") {
      if (!args.amount || !args.currency || !args.category) {
        return {
          success: false,
          error: "amount, currency, and category are required to add an expense",
          durationMs: Date.now() - start,
        };
      }
      const newExpense = {
        id: nanoid(),
        amount: args.amount,
        currency: args.currency,
        category: args.category,
        description: args.description || "",
        date: new Date(),
      };
      const trip = await TripModel.findOneAndUpdate(
        { _id: tripId },
        { $push: { expenses: newExpense } },
        { returnDocument: "after" },
      );
      if (!trip) return { success: false, error: "Trip not found", durationMs: Date.now() - start };
      socketService.broadcastMutation(tripId, {
        actorId: userId,
        type: "expenses-updated",
        data: trip.expenses,
      });
      await notifyTripParticipants(trip, userId, {
        type: "expense-updated",
        title: "Expense added",
        message: `${newExpense.amount} ${newExpense.currency} (${newExpense.category}) added to your trip to ${trip.destination}.`,
        link: `/app/trips/${tripId}`,
        tripId,
      });
      return {
        success: true,
        data: {
          message: `Added ${args.amount} ${args.currency} expense (${args.category}).`,
          expense: newExpense,
        },
        durationMs: Date.now() - start,
      };
    }

    if (args.action === "update") {
      if (!args.expenseId)
        return {
          success: false,
          error: "expenseId is required to update an expense",
          durationMs: Date.now() - start,
        };
      const fields = Object.fromEntries(
        (["amount", "currency", "category", "description"] as const)
          .filter((k) => args[k] !== undefined)
          .map((k) => [`expenses.$[elem].${k}`, args[k]]),
      );
      if (!Object.keys(fields).length)
        return { success: false, error: "Nothing to change", durationMs: Date.now() - start };
      const trip = await TripModel.findOneAndUpdate(
        { _id: tripId, "expenses.id": args.expenseId },
        { $set: fields },
        { returnDocument: "after", arrayFilters: [{ "elem.id": args.expenseId }] },
      );
      if (!trip)
        return { success: false, error: "Expense not found", durationMs: Date.now() - start };
      socketService.broadcastMutation(tripId, {
        actorId: userId,
        type: "expenses-updated",
        data: trip.expenses,
      });
      await notifyTripParticipants(trip, userId, {
        type: "expense-updated",
        title: "Expense updated",
        message: `An expense was updated on your trip to ${trip.destination}.`,
        link: `/app/trips/${tripId}`,
        tripId,
      });
      return {
        success: true,
        data: { message: "Expense updated." },
        durationMs: Date.now() - start,
      };
    }

    if (args.action === "remove") {
      if (!args.expenseId)
        return {
          success: false,
          error: "expenseId is required to remove an expense",
          durationMs: Date.now() - start,
        };
      const trip = await TripModel.findOneAndUpdate(
        { _id: tripId, "expenses.id": args.expenseId },
        { $pull: { expenses: { id: args.expenseId } } },
        { returnDocument: "after" },
      );
      if (!trip) {
        const tripExists = await TripModel.exists({ _id: tripId });
        return {
          success: false,
          error: tripExists ? "Expense not found" : "Trip not found",
          durationMs: Date.now() - start,
        };
      }
      socketService.broadcastMutation(tripId, {
        actorId: userId,
        type: "expenses-updated",
        data: trip.expenses,
      });
      await notifyTripParticipants(trip, userId, {
        type: "expense-updated",
        title: "Expense removed",
        message: `An expense was removed from your trip to ${trip.destination}.`,
        link: `/app/trips/${tripId}`,
        tripId,
      });
      return {
        success: true,
        data: { message: "Expense removed." },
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
      error: err.message || "Expense operation failed",
      durationMs: Date.now() - start,
    };
  }
}
