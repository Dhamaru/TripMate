// Atlas Agent — Tool Executor (switch dispatch with logging)

import { checkableTips } from "../../utils/ticketNames";
import type { ToolResult, AgentContext } from "../types";
import {
  weatherHandler,
  currencyHandler,
  emergencyHandler,
  placesHandler,
  tripHandler,
  tripsListHandler,
  packingHandler,
  translateHandler,
  budgetHandler,
  tripPlannerHandler,
  wrongDays,
  planMark,
  userPreferencesHandler,
  updateUserPreferencesHandler,
  packingListToolHandler,
  journalToolHandler,
  collaboratorToolHandler,
} from "./handlers";

// Phase 2B: gated destructive tools create a DB-backed pending action
// (see pendingActions.ts) instead of executing here. A confirmed:true arg is
// rejected by the strict Zod schemas — the model can never confirm its own
// action. The ONLY execution path for gated tools is
// POST /api/v1/agent/confirm-action with a real authenticated button click.
import OpenAI from "openai";
import { parseToolArgs } from "./toolSchemas";
import { getMasterOrchestrator } from "../multiAgent/MasterOrchestrator";
import { buildPendingSummary, createPendingAction, gatedActionForCall } from "../pendingActions";
import { requireTripAccessAsync } from "./rbac";
import { APPLY_CHANGES, TripEdits, applyChanges } from "../tripEdits";
import type { Change } from "../tripChanges";
import logger from "../../logger";
import { isQuotaError } from "../../services/agents/utils";
import { throwIfCancelled } from "../../services/untilCancelled";

export interface ExecutorDeps {
  /** This question's trip changes, saved or asked about once Atlas has finished. */
  edits?: TripEdits;
  openai: OpenAI | null;
  TripModel?: any;
  aiService: {
    peekWeather?: (city: string) => any | null;
    searchPlaces: (query: string, timeoutMs?: number) => Promise<any[]>;
    calculateBudgetBreakdown: (
      totalBudget: number,
      travelStyle: string,
      origin?: string,
      destination?: string,
      travelMedium?: string,
    ) => Promise<{
      accommodation: number;
      food: number;
      transport: number;
      activities: number;
      buffer: number;
      total: number;
      grandTransit?: number;
    }>;
    augmentJournalEntry: (
      content: string,
      destination?: string,
    ) => Promise<{
      augmentedContent: string;
      suggestedLabels: string[];
      sentiment: string;
    }>;
    getTravelHacks: (
      destination: string,
      typeOfTrip?: string,
    ) => Promise<{ hacks: string[]; economicalAlternatives: string[] }>;
    getProactiveInsights: (
      destination: string,
      itinerary: any[],
    ) => Promise<{ insights: string[]; suggestedPackingItems: string[] }>;
    resolveCoordinates: (address: string) => Promise<{ lat: number; lon: number } | null>;
    generateFallbackReply: (
      userMessage: string,
      systemPrompt: string,
      priorMessages?: Array<{ role: "user" | "assistant"; content: string }>,
    ) => Promise<string | null>;
  };
}

// A used-up allowance ends the answer: asking the model again would only fail again.
const ASKS_MODEL = new Set([
  "generate_packing_list",
  "augment_journal",
  "get_travel_hacks",
  "collaborate_with_agents",
]);
const usedUp = (name: string, err: unknown) => ASKS_MODEL.has(name) && isQuotaError(err);

/** Runs a tool call from the model. Throws only when the allowance is used up or nobody is
 * waiting any more: one bad call must not end the chat. */
export async function executeTool(
  name: string,
  argsJson: string,
  context: AgentContext,
  deps: ExecutorDeps,
): Promise<ToolResult> {
  throwIfCancelled();
  const start = Date.now();
  const failed = (error: unknown, stack?: string) =>
    logger.warn("ATLAS_TOOL_FAILED", {
      requestId: context.requestId,
      tool: name,
      error: String(error).slice(0, 300),
      stack,
    });
  try {
    const result = await checkAndRunTool(name, argsJson, context, deps, start);
    if (!result.success && !(result.data as any)?.requiresConfirmation) failed(result.error);
    return result;
  } catch (err: any) {
    if (usedUp(name, err)) throw err;
    failed(err?.message ?? err, err?.stack);
    // A made-up trip id fails as a cast error: to the person it's a trip that isn't there.
    const error =
      err?.name === "CastError"
        ? "Trip not found or access denied"
        : "Something went wrong with this step. Nothing was changed.";
    return { success: false, error, durationMs: Date.now() - start };
  }
}

async function checkAndRunTool(
  name: string,
  argsJson: string,
  context: AgentContext,
  deps: ExecutorDeps,
  start: number,
): Promise<ToolResult> {
  let args: Record<string, unknown>;

  try {
    args = JSON.parse(argsJson);
  } catch {
    return {
      success: false,
      error: `Invalid JSON arguments for tool ${name}`,
      durationMs: Date.now() - start,
    };
  }

  console.log(`[Atlas:Tool] ${name} called`, JSON.stringify(args).slice(0, 200));

  // Zod allowlist validation (reject unknown fields, bad types, Mongo operators)
  let parsedArgs: Record<string, unknown>;
  try {
    parsedArgs = parseToolArgs<Record<string, unknown>>(name, args);
  } catch (err: any) {
    return {
      success: false,
      error: `Invalid tool arguments: ${err?.message || "validation failed"}`,
      durationMs: Date.now() - start,
    };
  }

  // Session-only identity: userId comes from authenticated context, never tool args.
  if (Object.prototype.hasOwnProperty.call(parsedArgs, "userId")) {
    return {
      success: false,
      error: "userId must not be provided in tool args",
      durationMs: Date.now() - start,
    };
  }

  if (name === "modify_itinerary" || name === "manage_expense") {
    return changeTrip(name, parsedArgs, context, deps);
  }

  const gated = gatedActionForCall(name, parsedArgs);
  // A packing list of your own, with no trip, has nobody else to protect.
  const personal = name === "manage_packing_list" && !parsedArgs.tripId && !context.tripId;
  if (gated && !personal) {
    if (!context.userId) {
      return {
        success: false,
        error: "Authentication required",
        durationMs: Date.now() - start,
      };
    }
    const tripId = (parsedArgs.tripId as string | undefined) || context.tripId || "";
    // RBAC/minRole FIRST, before creating a pending action or reading any DB
    // data for the summary — a viewer must not be able to enqueue a gated
    // action or learn trip details from its summary.
    const access = await requireTripAccessAsync(
      context.userId,
      tripId,
      gated.minRole,
      deps.TripModel,
    );
    if (!access) {
      return {
        success: false,
        error: "Trip not found or access denied",
        durationMs: Date.now() - start,
      };
    }

    const refused = name === "finalize_trip_plan" && wrongDays(access.trip, parsedArgs.itinerary);
    if (refused) return { success: false, error: refused, durationMs: Date.now() - start };

    // Server-generated from validated args + the trip doc we just authorized,
    // never from model text. Only Zod-parsed args are persisted.
    const summary = await buildPendingSummary(name, gated.action, parsedArgs, access.trip);
    const pending = await createPendingAction({
      userId: context.userId,
      tripId,
      toolName: name,
      action: gated.action,
      args:
        name === "finalize_trip_plan"
          ? { ...parsedArgs, basedOn: planMark(access.trip) }
          : parsedArgs,
      summary,
    });
    return {
      success: false,
      error:
        "Confirmation required: tell the user exactly what this action will do and that they need to confirm it themselves using the button shown - you cannot confirm it for them.",
      data: {
        requiresConfirmation: true,
        pendingActionId: pending.id,
        summary,
        expiresAt: pending.expiresAt,
      },
      durationMs: Date.now() - start,
    };
  }

  return dispatchTool(name, parsedArgs, context, deps, start);
}

/** Adds to this question's changes. Without a question around it, settles straight away. */
async function changeTrip(
  name: string,
  args: Record<string, any>,
  context: AgentContext,
  deps: ExecutorDeps,
): Promise<ToolResult> {
  const edits = deps.edits ?? new TripEdits(context.userId || "", deps);
  const tripId = args.tripId || context.tripId || "";
  const result =
    name === "modify_itinerary"
      ? await edits.addStops(tripId, args.changes)
      : await edits.addExpense(tripId, args);
  if (deps.edits || !result.success) return result;

  const { undo, cards, failed, mutations } = await edits.settle();
  if (failed) return { success: false, error: failed };
  if (undo) return { success: true, data: { message: `${undo.summary}.`, undo, mutations } };
  if (!cards.length) return { success: true, data: { message: "Saved.", mutations } };
  const { id, ...card } = cards[0];
  return {
    success: false,
    error: "Confirmation required: nothing has changed until they press the button shown.",
    data: { requiresConfirmation: true, pendingActionId: id, ...card },
  };
}

/** The actual per-tool dispatch, separated from executeTool so the
 * confirm-action endpoint can invoke a previously-gated tool directly once
 * a real authenticated request (not an LLM tool call) confirms it — that
 * path INTENTIONALLY bypasses the gating block above only after verifying
 * session ownership, live RBAC, actionHash and an atomic single-use claim
 * in server/controllers/agent.controller.ts. */
export async function dispatchTool(
  name: string,
  args: Record<string, unknown>,
  context: AgentContext,
  deps: ExecutorDeps,
  start: number = Date.now(),
): Promise<ToolResult> {
  let result: ToolResult;

  try {
    switch (name) {
      case "get_weather":
        result = await weatherHandler(args as { location: string; units?: string }, deps);
        break;

      case "convert_currency":
        result = await currencyHandler(args as { amount: number; from: string; to: string });
        break;

      case "translate_text":
        result = await translateHandler(
          args as { text: string; sourceLang?: string; targetLang: string },
        );
        break;

      case "search_places":
        result = await placesHandler(
          args as { query: string; category?: string; location?: string; maxResults?: number },
          { aiService: deps.aiService },
        );
        break;

      case "get_emergency_info":
        result = await emergencyHandler(args as { destination: string; infoType?: string });
        break;

      case "get_travel_hacks": {
        const hackStart = Date.now();
        try {
          const hacks = await deps.aiService.getTravelHacks(
            (args as { destination: string }).destination,
            (args as { travelStyle?: string }).travelStyle,
          );
          result = {
            success: true,
            data: checkableTips(hacks),
            durationMs: Date.now() - hackStart,
          };
        } catch (err: any) {
          if (usedUp(name, err)) throw err;
          result = {
            success: false,
            error: err.message || "Travel hacks failed",
            durationMs: Date.now() - hackStart,
          };
        }
        break;
      }

      case "generate_packing_list":
        result = await packingHandler(
          { ...(args as any), tripId: (args as any).tripId || context.tripId },
          { openai: deps.openai },
          context.userId || "",
        );
        break;

      case "augment_journal": {
        const augStart = Date.now();
        try {
          const augmented = await deps.aiService.augmentJournalEntry(
            (args as { content: string }).content,
            (args as { destination?: string }).destination,
          );
          result = { success: true, data: augmented, durationMs: Date.now() - augStart };
        } catch (err: any) {
          if (usedUp(name, err)) throw err;
          result = {
            success: false,
            error: err.message || "Journal augmentation failed",
            durationMs: Date.now() - augStart,
          };
        }
        break;
      }

      case "get_budget_breakdown":
        result = await budgetHandler(
          { ...(args as any), tripId: (args as any).tripId || context.tripId },
          { aiService: deps.aiService },
        );
        break;

      case "list_trips":
        result = await tripsListHandler({}, context.userId || "");
        break;

      case "get_trip_details":
        result = await tripHandler(
          { tripId: (args as any).tripId || context.tripId || "", action: "get" },
          context.userId || "",
        );
        {
          const planned = deps.edits?.waiting(String((result.data as any)?.id ?? "")) ?? [];
          if (planned.length) (result.data as any).notSavedYet = planned;
        }
        break;

      case "finalize_trip_plan":
        result = await tripPlannerHandler(
          { ...(args as any), tripId: (args as any).tripId || context.tripId || "" },
          context.userId || "",
        );
        break;

      case APPLY_CHANGES:
        result = await applyChanges(
          context.userId || "",
          context.tripId || "",
          (args as { changes: Change[] }).changes,
          deps.TripModel,
        );
        break;

      case "get_user_preferences":
        result = await userPreferencesHandler({}, context.userId || "");
        break;
      case "update_user_preferences":
        result = await updateUserPreferencesHandler(args as any, context.userId || "");
        break;

      case "manage_packing_list":
        result = await packingListToolHandler(
          { ...(args as any), tripId: (args as any).tripId || context.tripId },
          context.userId || "",
        );
        break;

      case "create_journal_entry":
        result = await journalToolHandler(
          { ...(args as any), tripId: (args as any).tripId || context.tripId },
          context.userId || "",
        );
        break;

      case "manage_collaborator":
        result = await collaboratorToolHandler(
          { ...(args as any), tripId: (args as any).tripId || context.tripId || "" },
          context.userId || "",
        );
        break;

      case "collaborate_with_agents": {
        const collStart = Date.now();
        try {
          const orchestratorResult = await getMasterOrchestrator().run({
            trigger: "chat_message",
            userId: context.userId,
            tripId: context.tripId,
            message: (args as { request: string }).request,
            context: {
              // Map existing context to OrchestratorContext
              currentPage: (context as any).currentPage,
            },
          });
          result = {
            success: true,
            data: {
              summary: `Collaboration complete. Involved ${orchestratorResult.results.length} agents.`,
              results: orchestratorResult.results,
            },
            durationMs: Date.now() - collStart,
          };
        } catch (err: any) {
          if (usedUp(name, err)) throw err;
          result = {
            success: false,
            error: err.message || "Collaboration failed",
            durationMs: Date.now() - collStart,
          };
        }
        break;
      }

      default:
        result = { success: false, error: `Unknown tool: ${name}`, durationMs: Date.now() - start };
    }
  } catch (err: any) {
    if (usedUp(name, err)) throw err;
    result = {
      success: false,
      error: `Tool ${name} threw: ${err.message}`,
      durationMs: Date.now() - start,
    };
  }

  const elapsed = Date.now() - start;
  result.durationMs = elapsed;
  console.log(`[Atlas:Tool] ${name} ${result.success ? "OK" : "FAIL"} (${elapsed}ms)`);

  return result;
}
