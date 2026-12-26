// Collaborator Handler - owner-only per approved matrix (Phase 2A).
// Destructive access-control mutations are gated by executor confirmation (Phase 2A gate; Phase 2B real confirmation endpoint pending).

import type { ToolResult } from "../../types";
import { TripModel, UserModel } from "@shared/schema";
import { socketService } from "../../../services/SocketService";
import { closeLink } from "../../../services/leftTrip";
import { removeVotes } from "../../../services/removeVotes";
import { notifyUser, tellGroupAboutMember } from "../../../notifications";
import { sendCollaboratorInviteEmail } from "../../../email";
import { requireTripAccessAsync } from "../rbac";

export async function collaboratorToolHandler(
  args: {
    tripId: string;
    action: "add" | "remove";
    email?: string;
    role?: "editor" | "viewer";
    collaboratorId?: string;
  },
  contextUserId?: string,
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const userId = (contextUserId || "").trim();
    const tripId = (args.tripId || "").trim();
    if (!userId || !tripId) {
      return {
        success: false,
        error: "tripId and authenticated userId are required",
        durationMs: Date.now() - start,
      };
    }

    // Approved matrix: owner only.
    const access = await requireTripAccessAsync(userId, tripId, "owner");
    if (!access) {
      return {
        success: false,
        error: "Trip not found or access denied (owner only)",
        durationMs: Date.now() - start,
      };
    }

    if (args.action === "add") {
      if (!args.email)
        return {
          success: false,
          error: "email is required to add a collaborator",
          durationMs: Date.now() - start,
        };
      const userToAdd = await UserModel.findOne({ email: args.email.toLowerCase() });
      if (!userToAdd)
        return {
          success: false,
          error: `No TripMate user found with email ${args.email}`,
          durationMs: Date.now() - start,
        };
      const userToAddId = (userToAdd as any)._id.toString();
      if (userToAddId === userId)
        return {
          success: false,
          error: "You are already the owner of this trip",
          durationMs: Date.now() - start,
        };
      const already = access.trip.collaborators?.some((c: any) => c.userId === userToAddId);
      if (already)
        return {
          success: false,
          error: "That person is already a collaborator",
          durationMs: Date.now() - start,
        };

      const updated = await TripModel.findByIdAndUpdate(
        access.trip._id,
        {
          $push: {
            collaborators: {
              userId: userToAddId,
              role: args.role || "editor",
              joinedAt: new Date(),
            },
          },
        },
        { returnDocument: "after" },
      );
      socketService.broadcastMutation(access.trip._id, {
        type: "collaborators-updated",
        data: updated,
        actorId: userId,
      });
      if (updated) void tellGroupAboutMember(updated, userToAddId, "joined", userId);
      setImmediate(async () => {
        try {
          const inviter = await UserModel.findById(userId);
          const inviterName =
            (inviter &&
              (`${inviter.firstName || ""} ${inviter.lastName || ""}`.trim() || inviter.email)) ||
            "A TripMate user";
          const destination = access.trip.destination || "a trip";
          await sendCollaboratorInviteEmail(
            args.email!.toLowerCase(),
            inviterName,
            destination,
            access.trip._id,
            args.role || "editor",
          );
          await notifyUser({
            userId: userToAddId,
            type: "collaborator-invite",
            title: "Added to a trip",
            message: `${inviterName} added you as a${args.role === "viewer" ? " viewer" : "n editor"} on their trip to ${destination}.`,
            link: `/app/trips/${access.trip._id}`,
            tripId: access.trip._id,
          });
        } catch (e) {
          console.error("[Atlas:Collaborator] Invite email/notification failed:", e);
        }
      });
      return {
        success: true,
        data: {
          message: `Added ${args.email} as a${args.role === "viewer" ? " viewer" : "n editor"}.`,
        },
        durationMs: Date.now() - start,
      };
    }

    if (args.action === "remove") {
      if (!args.collaboratorId)
        return {
          success: false,
          error: "collaboratorId is required to remove a collaborator",
          durationMs: Date.now() - start,
        };
      await TripModel.updateOne(
        { _id: access.trip._id, "collaborators.userId": args.collaboratorId },
        {
          $pull: { collaborators: { userId: args.collaboratorId } },
          ...(await closeLink(access.trip, args.collaboratorId)),
        },
      );
      await removeVotes(args.collaboratorId, String(access.trip._id));
      const updated = await TripModel.findById(access.trip._id);
      socketService.removeFromTrip(args.collaboratorId, access.trip._id);
      socketService.broadcastMutation(access.trip._id, {
        type: "collaborators-updated",
        data: updated,
        actorId: userId,
      });
      await notifyUser({
        userId: args.collaboratorId,
        type: "collaborator-removed",
        title: "Removed from a trip",
        message: `You were removed as a collaborator on the trip to ${access.trip.destination}.`,
      });
      return {
        success: true,
        data: { message: "Collaborator removed." },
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
      error: err.message || "Collaborator operation failed",
      durationMs: Date.now() - start,
    };
  }
}
