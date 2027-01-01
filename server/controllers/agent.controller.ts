import { Request, Response, NextFunction } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { isValidObjectId } from "mongoose";
import { runAgentLoop } from "../agent/agentLoop";
import { AtlasMemoryService } from "../agent/memory";
import { AiUtilitiesService } from "../AiUtilitiesService";
import { UnauthorizedError, NotFoundError } from "../errors";
import { config } from "../config";
import OpenAI from "openai";
import { dispatchTool } from "../agent/tools/executor";
import {
  claimPendingAction,
  GENERIC_PENDING_ERROR,
  loadVerifiedPending,
  minRoleForPending,
  rejectPendingAction,
} from "../agent/pendingActions";
import { requireTripAccessAsync } from "../agent/tools/rbac";
import { whenClosed } from "../services/untilCancelled";
import { TripModel } from "@shared/schema";
import logger from "../logger";
import { reportError } from "../services/errorReporting";
import type { AgentResponse } from "../agent/types";

function isRealTripId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed === "general" || trimmed.startsWith("general:")) return false;
  return true;
}

async function assertTripViewerAccessIfRealTrip(tripId: unknown, userId: string) {
  if (!isRealTripId(tripId)) return;
  if (!isValidObjectId(tripId)) throw new NotFoundError("Trip not found");
  const access = await requireTripAccessAsync(userId, tripId, "viewer");
  if (!access) throw new NotFoundError("Trip not found");
}

// The agent loop builds its own model clients (see agentLoop.ts). This one
// is only for tool handlers that make their own LLM sub-call (e.g.
// packingHandler generating categories) — point it at Gemini's
// OpenAI-compatible endpoint so those keep working now the free chain is gone.
const emptyOpenai = config.GEMINI_API_KEY
  ? new OpenAI({
      apiKey: config.GEMINI_API_KEY,
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
      timeout: 30_000,
      maxRetries: 0, // quota/credit errors must not be retried
    })
  : null;
const aiService = new AiUtilitiesService();

/** One line per question to Atlas: how it went and how long it took, never what was said. */
function logReply(
  req: Request,
  start: number,
  outcome: AgentResponse["outcome"] | "dropped" | "crashed",
  result?: AgentResponse,
) {
  logger.info("ATLAS_REPLY", {
    requestId: req.requestId,
    outcome,
    durationMs: Date.now() - start,
    tools: result?.toolsUsed,
    confirmations: result?.pendingConfirmations?.length,
  });
}

export const chat = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  const signal = whenClosed(res); // before anything is waited for, or a hang-up is missed
  const { tripId, message, context: clientContext } = req.body;
  const userId = req.user?._id || req.user?.id;
  if (!userId) throw new UnauthorizedError();

  if (!message || !String(message).trim()) {
    return res.status(400).json({ message: "Message is required" });
  }

  const actualTripId = tripId || clientContext?.currentTripId || clientContext?.tripId;
  // Real trip ids must be authorized before building context/history or running the agent.
  // General/no-trip chat is unchanged.
  await assertTripViewerAccessIfRealTrip(actualTripId, String(userId));
  // See the streaming handler below for why this falls back instead of
  // dropping history entirely when no trip is open.
  const conversationKey = actualTripId || `general:${userId}`;

  // 1. Fetch conversation history
  const history = await AtlasMemoryService.getHistory(conversationKey, userId);

  // 2. Run Agent Loop
  // clientContext is client-supplied (req.body.context) — spreading it
  // after userId let a caller override the session-derived userId with
  // an arbitrary victim id, which every Atlas tool handler then trusted
  // as the acting user's identity. Strip it before spreading.
  const { userId: _clientUserId, ...safeClientContext } = clientContext ?? {};
  const result = await runAgentLoop(
    {
      message,
      userId,
      context: {
        ...safeClientContext,
        userId,
        tripId: actualTripId,
        requestId: req.requestId,
      },
      conversationHistory: history,
      conversationKey,
      signal,
    },
    {
      openai: emptyOpenai,
      aiService: aiService as any,
    },
  );

  if (result.outcome === "dropped") return logReply(req, start, "dropped");

  // 3. Save new messages to history
  if (result.message) {
    await AtlasMemoryService.addMessages(
      conversationKey,
      userId,
      [
        { role: "user", content: message },
        { role: "assistant", content: result.message, toolsUsed: result.toolsUsed },
      ],
      {
        totalToolCalls: result.toolsUsed.length,
        toolsUsed: result.toolsUsed,
        lastConfidence: result.confidence.score,
      },
    );
  }

  logReply(req, start, result.outcome, result);
  res.json({ ...result, conversationId: conversationKey });
});

export const stream = async (req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  const signal = whenClosed(res);
  try {
    const { tripId, message, context: clientContext } = req.query;
    const userId = req.user?._id || req.user?.id;
    if (!userId) throw new UnauthorizedError();

    if (!message || !String(message).trim()) {
      return res.status(400).json({ message: "Message is required" });
    }

    const tripIdStr = (tripId || req.query.currentTripId) as string;
    const messageStr = message as string;
    const currentPage = req.query.currentPage as string;

    let contextObj: any = {};
    if (clientContext) {
      try {
        contextObj = JSON.parse(clientContext as string);
      } catch (e) {
        console.warn("[Agent:Controller] Failed to parse clientContext", e);
      }
    }

    // Real trip ids must be authorized before opening SSE, building context/history, or running the agent.
    const candidateTripId = tripIdStr || contextObj?.currentTripId || contextObj?.tripId;
    if (isRealTripId(candidateTripId)) {
      if (!isValidObjectId(candidateTripId)) {
        return res.status(404).json({ error: "Trip not found" });
      }
      const access = await requireTripAccessAsync(String(userId), candidateTripId, "viewer");
      if (!access) return res.status(404).json({ error: "Trip not found" });
    }

    // Set SSE headers. X-Accel-Buffering / X-Sourcemap-esque proxy hints matter
    // here — hosted platforms commonly front the app with an nginx-style proxy
    // that buffers responses by default, which would defeat token-by-token
    // streaming entirely (the client would see nothing until the whole
    // response completes, then get it all at once).
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    req.socket.setNoDelay(true);
    res.flushHeaders();
    // The phone locked, the signal went, or the person closed the chat.
    res.on("close", () => {
      if (!res.writableEnded) logReply(req, start, "dropped");
    });

    if (currentPage && !contextObj.currentPage) contextObj.currentPage = currentPage;
    if (tripIdStr && !contextObj.currentTripId) contextObj.currentTripId = tripIdStr;

    // Conversation memory needs a key regardless of whether a trip is
    // open — Atlas is very commonly used before any trip exists yet
    // ("plan a trip to Goa"), and previously that case got no history at
    // all, so every message was a cold start with zero memory of what
    // was just said. Falls back to a per-user "general" bucket, kept
    // separate from `tripIdStr` itself (which stays the real trip id or
    // undefined) since tools that operate on a specific trip must not
    // receive this synthetic key as if it were one.
    const conversationKey = tripIdStr || `general:${userId}`;

    // 1. Fetch conversation history
    const history = await AtlasMemoryService.getHistory(conversationKey, userId);

    let tokensSent = false;

    // 2. Run Agent Loop with callbacks
    // Same client-controlled-identity issue as the chat handler above —
    // contextObj comes from a client-supplied query param.
    const { userId: _clientUserId, ...safeContextObj } = contextObj ?? {};
    const result = await runAgentLoop(
      {
        message: messageStr,
        userId,
        context: {
          ...safeContextObj,
          userId,
          tripId: tripIdStr,
          requestId: req.requestId,
        },
        conversationHistory: history,
        conversationKey,
        onToken: (token) => {
          tokensSent = true;
          res.write(`data: ${JSON.stringify({ type: "token", content: token })}\n\n`);
        },
        signal,
        onReset: (text) => {
          res.write(`data: ${JSON.stringify({ type: "reset", content: text })}\n\n`);
        },
        onTool: (toolName) => {
          res.write(`data: ${JSON.stringify({ type: "tool", tool: toolName })}\n\n`);
        },
      },
      {
        openai: emptyOpenai,
        aiService: aiService as any,
      },
    );

    // They've gone: "dropped" is logged already, and there's nobody to tell.
    if (result.outcome === "dropped") return res.end();

    // 3. Save new messages to history
    if (result.message) {
      await AtlasMemoryService.addMessages(
        conversationKey,
        userId,
        [
          { role: "user", content: messageStr },
          { role: "assistant", content: result.message, toolsUsed: result.toolsUsed },
        ],
        {
          totalToolCalls: result.toolsUsed.length,
          toolsUsed: result.toolsUsed,
          lastConfidence: result.confidence.score,
        },
      );
    }

    // 4. Send final combined event
    if (!tokensSent && result.message) {
      res.write(`data: ${JSON.stringify({ type: "token", content: result.message })}\n\n`);
    }
    res.write(
      `data: ${JSON.stringify({
        type: "done",
        conversationId: conversationKey,
        toolsUsed: result.toolsUsed,
        confidence: result.confidence,
        feasibilityScore: result.feasibilityScore,
        mutations: result.mutations,
        structuredData: result.structuredData,
        pendingConfirmations: result.pendingConfirmations,
        undo: result.undo,
      })}\n\n`,
    );

    if (!res.closed) logReply(req, start, result.outcome, result);
    res.end();
  } catch (error: any) {
    // Nothing sent yet: a normal error response, logged by the error handler.
    if (!res.headersSent) return next(error);
    logger.error("ATLAS_STREAM_ERROR", {
      requestId: req.requestId,
      error: String(error?.message ?? error).slice(0, 300),
      stack: error?.stack,
    });
    reportError(error, req.originalUrl);
    logReply(req, start, "crashed");
    res.write(`data: ${JSON.stringify({ type: "error", error: "Internal stream error" })}\n\n`);
    res.end();
  }
};

// `general:${userId}` is what chat/stream already fall back to (see the
// `actualTripId || \`general:${userId}\`` chain above) whenever no trip is
// open — but that URL path param can't be empty, so the client sends the
// literal string "general" and this resolves it to the exact same key.
// Keeps the `general:` format a server-only convention the client never
// has to construct itself.
function resolveConversationKey(tripId: string, userId: string): string {
  return tripId === "general" ? `general:${userId}` : tripId;
}

export const getHistory = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const { tripId } = req.params;
  const userId = req.user!._id;
  const history = await AtlasMemoryService.getHistory(
    resolveConversationKey(tripId, userId),
    userId,
  );
  res.json(history);
});

export const clearHistory = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { tripId } = req.params;
    const userId = req.user!._id;
    const success = await AtlasMemoryService.clearHistory(
      resolveConversationKey(tripId, userId),
      userId,
    );
    res.json({ success });
  },
);

// Executes a tool call Atlas previously gated behind confirmation (see
// server/agent/tools/executor.ts and server/agent/pendingActions.ts).
// This is the ONLY path that can run those tools — the chat/stream handlers
// above never execute them directly, no matter what the model's tool-call
// arguments say. Real confirmation is this authenticated request itself,
// from whoever clicked the confirmation button in their own browser.
export const confirmAction = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    if (!userId) throw new UnauthorizedError();

    const { pendingActionId } = req.body;

    // Verify in order: exists, owned by session user, status=pending, not
    // expired (checked in code, not only by the TTL index), actionHash
    // matches stored args. Every failure returns the same generic error so
    // another user's pending action or its summary can never leak.
    const pending = await loadVerifiedPending(pendingActionId, userId);
    if (!pending) throw new NotFoundError(GENERIC_PENDING_ERROR);

    // RBAC is re-checked at confirm time — the user's role may have been
    // revoked (editor -> viewer, owner -> removed) since the pending was made.
    const minRole = minRoleForPending(pending.toolName, pending.action);
    if (!minRole) throw new NotFoundError(GENERIC_PENDING_ERROR);
    const access = await requireTripAccessAsync(userId, pending.tripId, minRole, TripModel);
    if (!access) throw new NotFoundError(GENERIC_PENDING_ERROR);

    // Atomic single-use claim BEFORE executing: double-click, replay, or a
    // concurrent request cannot run the same pending action twice.
    const claimed = await claimPendingAction(pending);
    if (!claimed) throw new NotFoundError(GENERIC_PENDING_ERROR);

    // INTENTIONAL GATE BYPASS: dispatchTool skips executeTool's confirmation
    // gate ONLY on this path, because the checks above are strictly stronger:
    // real authenticated session + ownership + live RBAC + actionHash +
    // single-use claim from a real button click. Args are the Zod-parsed
    // args persisted by the executor, never raw model output.
    const result = await dispatchTool(
      pending.toolName,
      pending.args as Record<string, unknown>,
      { userId, tripId: pending.tripId },
      {
        openai: emptyOpenai,
        aiService: aiService as any,
        TripModel,
      },
    );

    const { success, data, error } = result as { success: boolean; data?: any; error?: string };
    await remember(
      pending,
      success
        ? `${pending.action === "undo" ? "Undone" : "Confirmed and saved"}: ${data?.saved?.join(". ") || pending.summary}`
        : `That wasn't saved: ${error}`,
    );
    res.json(result);
  },
);

/** Atlas can't see the buttons, so what was pressed goes into the conversation. */
const remember = (pending: any, content: string) =>
  AtlasMemoryService.addMessages(pending.tripId, pending.userId, [{ role: "assistant", content }]);

export const rejectAction = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    if (!userId) throw new UnauthorizedError();

    const { pendingActionId } = req.body;
    const pending = await loadVerifiedPending(pendingActionId, userId);
    const rejected = await rejectPendingAction(pendingActionId, userId);
    if (!rejected) throw new NotFoundError(GENERIC_PENDING_ERROR);
    if (pending) await remember(pending, `Declined, so not changed: ${pending.summary}`);

    res.json({ success: true });
  },
);
