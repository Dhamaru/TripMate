import mongoose, { Document, Schema } from "mongoose";

// Phase 2B: DB-backed pending confirmation ledger for destructive Atlas tools.
// In-memory ledgers do not survive a restart or a multi-instance deployment,
// and cannot support an atomic single-use claim (findOneAndUpdate pending -> used).

export type PendingActionStatus = "pending" | "confirmed" | "rejected" | "expired" | "used";

export interface IPendingAgentAction extends Document {
  userId: string;
  tripId: string;
  toolName: string;
  action: string;
  args: Record<string, unknown>;
  actionHash: string;
  summary: string;
  status: PendingActionStatus;
  expiresAt: Date;
  createdAt: Date;
  usedAt?: Date | null;
}

const PendingAgentActionSchema = new Schema<IPendingAgentAction>(
  {
    // User._id is a nanoid string; Trip._id is a Mongo ObjectId kept as a
    // string here (see rbac.ts's safe-id checks).
    userId: { type: String, required: true, index: true },
    tripId: { type: String, required: true, index: true },
    toolName: { type: String, required: true },
    action: { type: String, required: true },
    // Only the Zod-parsed args from executeTool are ever stored here — never raw model output.
    args: { type: Schema.Types.Mixed, required: true },
    actionHash: { type: String, required: true },
    summary: { type: String, required: true },
    status: {
      type: String,
      enum: ["pending", "confirmed", "rejected", "expired", "used"],
      default: "pending",
      index: true,
    },
    // TTL index frees expired rows, but expiry is also checked in code on every read/claim.
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    usedAt: { type: Date, default: null },
  },
  // minimize: dropping an empty object from args would break the hash check.
  { timestamps: { createdAt: true, updatedAt: true }, minimize: false },
);

PendingAgentActionSchema.index({ userId: 1, status: 1 });

export const PendingAgentActionModel =
  mongoose.models.PendingAgentAction ||
  mongoose.model<IPendingAgentAction>("PendingAgentAction", PendingAgentActionSchema);
