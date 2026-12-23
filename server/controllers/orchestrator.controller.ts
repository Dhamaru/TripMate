import { Request, Response, NextFunction } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { isValidObjectId } from "mongoose";
import { MasterOrchestrator } from "../agent/multiAgent/MasterOrchestrator";
import { OrchestratorInput, OrchestratorTrigger } from "../agent/multiAgent/types";
import logger from "../logger";
import { AgentJob } from "../models/AgentJob";
import { requireTripAccessAsync } from "../agent/tools/rbac";
import { NotFoundError } from "../errors";

const orchestrator = new MasterOrchestrator();

async function assertTripEditorAccessIfPresent(tripId: unknown, userId: string) {
  if (tripId === undefined || tripId === null || String(tripId).trim() === "") return;
  if (typeof tripId !== "string" || !isValidObjectId(tripId)) {
    throw new NotFoundError("Trip not found");
  }
  const access = await requireTripAccessAsync(userId, tripId, "editor");
  if (!access) throw new NotFoundError("Trip not found");
}

/**
 * Starts a new multi-agent pipeline and immediately returns a jobId
 */
export const runPipeline = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const { trigger, context, tripId, message } = req.body;
  const userId = req.user?._id || req.user?.id;

  if (!userId) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }

  if (!trigger) {
    return res.status(400).json({ success: false, error: "Trigger is required" });
  }

  // Body userId is ignored; session userId is the only identity source.
  await assertTripEditorAccessIfPresent(tripId, String(userId));

  const input: OrchestratorInput = {
    userId,
    trigger: trigger as OrchestratorTrigger,
    context: context || {},
    tripId,
    message,
  };

  // We run the pipeline synchronously for now to return the final result.
  // The PRD mentions SSE streaming, which we implement in streamResults below.
  // If the client calls `/run` without streaming, they get the full response.
  const result = await orchestrator.run(input);

  res.status(200).json({
    success: true,
    data: result,
  });
});

/**
 * Establishes an SSE connection to stream agent results as they finish
 * for a specific user action trigger.
 */
export const streamResults = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { trigger, context, tripId, message } = req.body; // In SSE, this is often a GET with query params, but PRD implies we trigger and stream. We'll use a POST for the trigger that returns an SSE stream.
    const userId = req.user?._id || req.user?.id;

    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    // Body userId is ignored; session userId is the only identity source.
    // Check access before opening the SSE stream so denial is a normal 404 JSON.
    if (tripId !== undefined && tripId !== null && String(tripId).trim() !== "") {
      if (typeof tripId !== "string" || !isValidObjectId(tripId)) {
        return res.status(404).json({ error: "Trip not found" });
      }
      const access = await requireTripAccessAsync(String(userId), tripId, "editor");
      if (!access) return res.status(404).json({ error: "Trip not found" });
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    // Send initial connection successful ping
    res.write('event: connected\ndata: {"status": "streaming ready"}\n\n');

    const input: OrchestratorInput = {
      userId,
      trigger: trigger as OrchestratorTrigger,
      context: context || {},
      tripId,
      message,
    };

    // Pass the response object so the orchestrator can write chunks to it
    await orchestrator.run(input, res);

    // Response is ended by MasterOrchestrator
  } catch (error) {
    logger.error("[OrchestratorController] Stream failed:", error);
    res.write(`event: error\ndata: ${JSON.stringify({ error: "Stream interrupted" })}\n\n`);
    res.end();
  }
};

/**
 * Gets the status of a previously run background job
 */
export const getJob = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const { jobId } = req.params;
  const userId = req.user?._id || req.user?.id;

  const job = await AgentJob.findOne({ jobId, userId });

  if (!job) {
    return res.status(404).json({ success: false, error: "Job not found" });
  }

  res.status(200).json({
    success: true,
    data: job,
  });
});

/**
 * Lists historical jobs for the user, optionally filtered by tripId
 */
export const getJobs = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  const { tripId } = req.query;

  const query: any = { userId };
  if (tripId) query.tripId = tripId;

  const jobs = await AgentJob.find(query).sort({ createdAt: -1 }).limit(20);

  res.status(200).json({
    success: true,
    data: jobs,
  });
});
