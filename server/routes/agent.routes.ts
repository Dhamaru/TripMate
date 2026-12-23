import { Router } from "express";
import {
  chat,
  stream,
  getHistory,
  clearHistory,
  confirmAction,
  rejectAction,
} from "../controllers/agent.controller";
import { requireAuth } from "../middleware/auth.middleware";
import { aiLimiter } from "../middleware/rateLimit.middleware";
import { requireSameOriginFetch } from "../middleware/csrf.middleware";
import { validate } from "../middleware/validate";
import { agentMessageSchema, confirmActionSchema, rejectActionSchema } from "../schemas/agent.schemas";

const router = Router();

/**
 * @swagger
 * /agent/chat:
 *   post:
 *     tags: [Agent]
 *     summary: Send message to Atlas AI agent (non-streaming)
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AgentMessage'
 *     responses:
 *       200:
 *         description: Agent response with toolsUsed, confidence, structuredData
 */
router.post("/chat", requireAuth, aiLimiter, validate(agentMessageSchema), chat);

/**
 * @swagger
 * /agent/chat/stream:
 *   get:
 *     tags: [Agent]
 *     summary: Stream Atlas AI agent response via SSE
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: message
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: conversationId
 *         schema: { type: string }
 *       - in: query
 *         name: currentTripId
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: SSE stream of token/tool/done/error events
 *         content:
 *           text/event-stream:
 *             schema:
 *               type: string
 */
router.get("/chat/stream", requireSameOriginFetch, requireAuth, aiLimiter, stream);

/**
 * @swagger
 * /agent/history/{tripId}:
 *   get:
 *     tags: [Agent]
 *     summary: Get conversation history for a trip
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: tripId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Array of message objects
 *   delete:
 *     tags: [Agent]
 *     summary: Clear conversation history for a trip
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: tripId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: '{ success: true }'
 */
router.get("/history/:tripId", requireAuth, getHistory);
router.delete("/history/:tripId", requireAuth, clearHistory);

/**
 * @swagger
 * /agent/confirm-action:
 *   post:
 *     tags: [Agent]
 *     summary: Execute a tool call Atlas held back pending user confirmation
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [pendingActionId]
 *             additionalProperties: false
 *             properties:
 *               pendingActionId: { type: string }
 *     responses:
 *       200:
 *         description: ToolResult of the confirmed action
 *       404:
 *         description: Confirmation invalid, expired, already used, or not owned by the requester
 */
router.post(
  "/confirm-action",
  requireSameOriginFetch,
  requireAuth,
  aiLimiter,
  validate(confirmActionSchema),
  confirmAction,
);

/**
 * @swagger
 * /agent/reject-action:
 *   post:
 *     tags: [Agent]
 *     summary: Reject a pending destructive action without executing it
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [pendingActionId]
 *             additionalProperties: false
 *             properties:
 *               pendingActionId: { type: string }
 *     responses:
 *       200:
 *         description: '{ success: true }'
 *       404:
 *         description: Confirmation invalid, expired, already used, or not owned by the requester
 */
router.post(
  "/reject-action",
  requireSameOriginFetch,
  requireAuth,
  aiLimiter,
  validate(rejectActionSchema),
  rejectAction,
);

export default router;
