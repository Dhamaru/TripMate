import { Request, Response, NextFunction } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { TripModel, UserModel } from "@shared/schema";
import { BadRequestError, NotFoundError, ForbiddenError } from "../errors";
import { socketService } from "../services/SocketService";
import { sendCollaboratorInviteEmail } from "../email";
import { notifyUser } from "../notifications";
import { closeLink, rememberHere } from "../services/leftTrip";
import { removeVotes, setMemberOut } from "../services/removeVotes";
import {
  shouldSanitizeTripForUser,
  sanitizeTripForGuest,
  sanitizeCollaboratorsForGuest,
  opaqueMemberId,
  attachMyVoteToTrip,
} from "../utils/tripSanitizer";

export const addCollaborator = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const { id: tripId } = req.params;
    const { email, role } = req.body;

    // Guest accounts are free and anonymous; inviting real people needs an account.
    if ((req.user as any)?.isGuest) {
      throw new BadRequestError("Create a free account to invite people to your trip.");
    }

    // Only the primary owner can add collaborators
    const trip = await TripModel.findOne({ _id: tripId, userId });
    if (!trip) throw new NotFoundError("Trip not found or access denied");

    const userToAdd = await UserModel.findOne({ email: email.toLowerCase() });
    if (!userToAdd) throw new NotFoundError("User with this email not found");

    const userToAddId = (userToAdd as any)._id.toString();

    if (userToAddId === userId?.toString()) {
      throw new BadRequestError("You are already the owner of this trip");
    }

    const isAlreadyCollaborator = trip.collaborators?.some((c) => c.userId === userToAddId);
    if (isAlreadyCollaborator) {
      throw new BadRequestError("User is already a collaborator");
    }

    // Conditional push: two simultaneous invites for the same person both
    // passed the check above and added them twice.
    const updatedTrip = await TripModel.findOneAndUpdate(
      { _id: tripId, "collaborators.userId": { $ne: userToAddId } },
      {
        $push: {
          collaborators: {
            userId: userToAddId,
            role: role || "editor",
            joinedAt: new Date(),
          },
        },
      },
      { returnDocument: "after" },
    );
    if (!updatedTrip) throw new BadRequestError("User is already a collaborator");

    socketService.broadcastMutation(
      tripId,
      { type: "collaborators-updated", data: updatedTrip },
      String(userId),
    );

    res.json(updatedTrip);

    // Fire-and-forget — the invited user otherwise has no way to find
    // out they were added except being live on a socket connection to
    // this exact trip at this exact moment, which basically never
    // happens. Same silent-feature-gap pattern as the feedback form.
    setImmediate(async () => {
      try {
        const inviter = await UserModel.findById(userId);
        const inviterName =
          (inviter &&
            (`${inviter.firstName || ""} ${inviter.lastName || ""}`.trim() || inviter.email)) ||
          "A TripMate user";
        const destination = trip.destination || "a trip";
        await sendCollaboratorInviteEmail(
          email.toLowerCase(),
          inviterName,
          destination,
          tripId,
          role || "editor",
        );
        await notifyUser({
          userId: userToAddId,
          type: "collaborator-invite",
          title: "Added to a trip",
          message: `${inviterName} added you as a${role === "viewer" ? " viewer" : "n editor"} on their trip to ${destination}.`,
          link: `/app/trips/${tripId}`,
          tripId,
        });
      } catch (e) {
        console.error("[Collaborator] Invite email/notification failed:", e);
      }
    });
  },
);

const STATUS_NEWS = {
  out: ["can't make it", "can't make it to"],
  back: ["is back in", "is back in for"],
  left: ["left the trip", "left your trip to"],
};

/** Tells the organiser what someone did about coming, keeping one unread note per person. */
async function tellOrganiser(trip: any, userId: string, what: keyof typeof STATUS_NEWS) {
  const person = await UserModel.findById(userId).select("firstName").lean();
  const name = person?.firstName || "A friend";
  const tripId = String(trip._id);
  await notifyUser({
    userId: String(trip.userId),
    type: "member-status",
    title: `${name} ${STATUS_NEWS[what][0]}`,
    message: `${name} ${STATUS_NEWS[what][1]} ${trip.destination}.`,
    link: `/app/trips/${tripId}`,
    tripId,
    actorName: name,
    groupKey: `member-status:${tripId}:${userId}`,
  }).catch((e) => console.error("[Collaborator] organiser not notified:", e?.message));
}

/**
 * "Can't make it" and "I'm back". A member changes only their own status; the
 * organiser changes anyone's, but isn't in the list, so can't be out.
 */
export const setCollaboratorOut = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction) => {
    const userId = String(req.user!._id || req.user!.id);
    const { id: tripId, collaboratorId } = req.params;
    const out: boolean = req.body.out;

    const own = [userId, "me", opaqueMemberId(userId)].includes(collaboratorId);
    const target = own ? userId : collaboratorId;
    const allowed = await TripModel.exists(
      own ? { _id: tripId, "collaborators.userId": userId } : { _id: tripId, userId },
    );
    const changed = allowed && (await setMemberOut(tripId, target, out));
    const trip = changed === null ? null : await TripModel.findById(tripId);
    if (!trip) throw new NotFoundError("That person isn't on this trip");

    if (changed) {
      socketService.broadcastMutation(
        tripId,
        { type: "collaborators-updated", data: trip, silent: true },
        userId,
      );
      if (own) await tellOrganiser(trip, userId, out ? "out" : "back");
    }

    const isRoomGuest = Boolean((req.user as any)?.isRoomGuest);
    res.json(
      shouldSanitizeTripForUser(trip, userId, isRoomGuest)
        ? sanitizeTripForGuest(trip, userId)
        : attachMyVoteToTrip(trip, userId),
    );
  },
);

export const removeCollaborator = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const { id: tripId, collaboratorId } = req.params;

    // The owner can remove anyone; a collaborator can remove themselves (leave),
    // including via their sanitized opaqueMemberId (member_<hash>) or "me".
    const leaving =
      String(userId) === String(collaboratorId) ||
      String(collaboratorId) === "me" ||
      String(collaboratorId) === opaqueMemberId(userId);
    const targetCollaboratorId = leaving ? String(userId) : String(collaboratorId);
    const trip = await TripModel.findOne(
      leaving ? { _id: tripId, "collaborators.userId": String(userId) } : { _id: tripId, userId },
    );
    if (!trip) throw new NotFoundError("Trip not found or access denied");

    const isRoomGuest = Boolean((req.user as any)?.isRoomGuest);
    const shouldSanitize = shouldSanitizeTripForUser(
      trip,
      userId ? String(userId) : undefined,
      isRoomGuest,
    );

    // Only someone actually on the trip can be removed (and notified). They
    // leave the member list first, so they can't vote again, then their votes go.
    const removed = await TripModel.findOneAndUpdate(
      { _id: tripId, "collaborators.userId": targetCollaboratorId },
      {
        $pull: { collaborators: { userId: targetCollaboratorId } },
        ...(await closeLink(trip, targetCollaboratorId)),
      },
    );
    if (!removed) throw new NotFoundError("That person isn't on this trip");
    if (leaving) rememberHere(req, res, targetCollaboratorId);
    await removeVotes(targetCollaboratorId, tripId);
    const updatedTrip = await TripModel.findById(tripId);
    if (!updatedTrip) throw new NotFoundError("Trip not found or access denied");

    // Out of the room first, so the removed user doesn't get this last update.
    socketService.removeFromTrip(targetCollaboratorId, tripId, leaving);
    socketService.broadcastMutation(
      tripId,
      { type: "collaborators-updated", data: updatedTrip, silent: leaving },
      String(userId),
    );
    if (leaving) await tellOrganiser(trip, String(userId), "left");
    // Notify the removed person directly — they're no longer in
    // trip.collaborators after the $pull above, so notifyTripParticipants
    // (which reads the trip's current participant list) can't reach them.
    if (!leaving) {
      await notifyUser({
        userId: targetCollaboratorId,
        type: "collaborator-removed",
        title: "Removed from a trip",
        message: `You were removed as a collaborator on the trip to ${trip.destination}.`,
      });
    }

    res.json(
      shouldSanitize
        ? sanitizeTripForGuest(updatedTrip, userId ? String(userId) : undefined)
        : updatedTrip,
    );
  },
);

/** People who left or were removed, and can't come back by the link in use now. Organiser only. */
export const getLeft = asyncHandler(async (req: Request, res: Response) => {
  const trip = await TripModel.findOne({ _id: req.params.id, userId: req.user?._id })
    .select("inviteToken collaborators.userId left")
    .lean();
  if (!trip) throw new NotFoundError("Trip not found or access denied");
  const on = (trip.collaborators ?? []).map((c: any) => String(c.userId));
  res.json(
    (trip.left ?? [])
      .filter(
        (l: any, i: number, all: any[]) =>
          l.token === trip.inviteToken &&
          !on.includes(l.userId) &&
          all.findLastIndex((x) => x.id === l.id) === i, // left more than once
      )
      .map((l: any) => ({ id: l.id, name: l.name, at: l.at })),
  );
});

export const allowBack = asyncHandler(async (req: Request, res: Response) => {
  const trip = await TripModel.findOneAndUpdate(
    { _id: req.params.id, userId: req.user?._id, "left.id": req.params.leftId },
    { $pull: { left: { id: req.params.leftId } } },
    { timestamps: false },
  );
  if (!trip) throw new NotFoundError("That person isn't on the list any more");
  res.json({ ok: true });
});

export const getCollaborators = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const { id: tripId } = req.params;

    // Primary owner OR collaborator can view the list (single access-scoped query).
    const trip = await TripModel.findOne({
      $or: [
        { _id: tripId, userId },
        { _id: tripId, "collaborators.userId": userId },
      ],
    }).populate({
      path: "collaborators.userId",
      select: "firstName lastName email profileImageUrl avatar",
    });

    if (!trip) throw new ForbiddenError("Trip not found or access denied");

    const isRoomGuest = Boolean((req.user as any)?.isRoomGuest);
    if (shouldSanitizeTripForUser(trip, userId ? String(userId) : undefined, isRoomGuest)) {
      res.json(
        sanitizeCollaboratorsForGuest(
          trip.collaborators || [],
          userId ? String(userId) : undefined,
        ),
      );
      return;
    }

    res.json(trip.collaborators || []);
  },
);
