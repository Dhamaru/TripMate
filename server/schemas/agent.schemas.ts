import { z } from "zod";

export const agentMessageSchema = z.object({
  body: z.object({
    tripId: z.string().optional(),
    message: z.string().min(1, "Message is required"),
    context: z.record(z.string(), z.any()).optional(),
  }),
});

// Phase 2B: confirm/reject accept ONLY { pendingActionId } — no tool args,
// userId, tripId, or confirmed flag can ever reach the endpoint.
const pendingActionIdBody = z
  .object({
    pendingActionId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-f\d]{24}$/i, "Invalid pendingActionId"),
  })
  .strict();

// `validate()` always passes { body, query, params }; body is strict so extra
// fields are rejected, and query/params are stripped from req by validate().
export const confirmActionSchema = z.object({ body: pendingActionIdBody });
export const rejectActionSchema = z.object({ body: pendingActionIdBody });
