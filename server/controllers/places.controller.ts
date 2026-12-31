import { Request, Response } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { TripModel } from "@shared/schema";
import { arrangePlaces, citiesSeen, placesOf, short, type Place } from "@shared/places";
import { ConflictError, NotFoundError } from "../errors";
import { PendingAgentActionModel } from "../models/PendingAgentAction";
import { notifyTripParticipants } from "../notifications";
import { refreshTransitEstimate } from "../services/transitEstimate";
import { socketService } from "../services/SocketService";
import { attachMyVoteToTrip } from "../utils/tripSanitizer";
import { fetchImageForTrip, lastDay, stripOwnerInviteFields, withIds } from "./trips.controller";

/**
 * Changes which cities a trip visits, in what order and for how long. Days move
 * whole, with their stops and votes. If a day with stops would go, nothing is
 * saved until `stops` says whether to move or delete them.
 */
export const putPlaces = asyncHandler(async (req: Request, res: Response) => {
  const userId = String(req.user!._id);
  const { id } = req.params;
  const { stops, lost: agreed } = req.body as { stops?: "move" | "delete"; lost?: string[] };
  const next = withIds(req.body.places);
  const canEdit = {
    _id: id,
    $or: [{ userId }, { collaborators: { $elemMatch: { userId, role: "editor" } } }],
  };

  // A vote or a friend's edit may land while this is worked out: read again and retry.
  for (let attempt = 0; attempt < 5; attempt++) {
    const trip: any = await TripModel.findOne(canEdit).lean();
    if (!trip) throw new NotFoundError("Trip not found or access denied");
    const before = placesOf(trip);
    // The form sends every city and fare, so an old one would undo a friend's change.
    if (req.body.base !== undefined && req.body.base !== citiesSeen(trip))
      throw new ConflictError("The cities on this trip just changed. Look again before you save.");

    const plan = arrangePlaces(trip, next, stops);
    const ids = plan.lost.map((s) => String(s.id));
    // "Delete them" only covers the stops they were shown.
    const unseen = stops === "delete" && ids.some((lostId) => !agreed?.includes(lostId));
    if (plan.lost.length && (!stops || unseen)) {
      res.status(409).json({
        error: "Some stops are on days that are going.",
        code: "STOPS_WITHOUT_A_DAY",
        stops: plan.lost,
      });
      return;
    }

    const shape = (list: Place[]) => list.map((p) => [p.id, p.name, p.days]).join("|");
    const changed = shape(before) !== shape(plan.places);
    const first = plan.places[0].name;
    const newFirst = first !== trip.destination;
    const several = plan.places.length > 1;
    // Hotel and food figures people typed themselves are for the whole trip, whatever the order.
    const { ownHotel, ownFood } = trip.costBreakdown ?? {};
    const own =
      plan.days === trip.days && (ownHotel !== undefined || ownFood !== undefined)
        ? {
            ...(ownHotel !== undefined ? { ownHotel } : {}),
            ...(ownFood !== undefined ? { ownFood } : {}),
          }
        : null;
    const saved = await TripModel.findOneAndUpdate(
      { ...canEdit, updatedAt: trip.updatedAt },
      {
        $set: {
          destination: first,
          days: plan.days,
          ...(several ? { places: plan.places } : {}),
          ...(changed ? { itinerary: plan.itinerary } : {}),
          ...(changed && trip.startDate ? { endDate: lastDay(trip.startDate, plan.days) } : {}),
          ...(changed && own ? { costBreakdown: own } : {}),
          ...(plan.skipped ? { "voting.skipped": plan.skipped } : {}),
        },
        $unset: {
          ...(several ? {} : { places: "" }),
          // Worked out for other cities or another number of days.
          ...(changed && !own ? { costBreakdown: "" } : {}),
          ...(changed && trip.transitEstimate !== 0 ? { transitEstimate: "" } : {}),
          ...(newFirst ? { imageUrl: "", imageCaption: "", imageCredit: "" } : {}),
        },
      },
      { returnDocument: "after", runValidators: true },
    );
    if (!saved) {
      await new Promise((r) => setTimeout(r, Math.random() * 40));
      continue;
    }

    if (changed) {
      // Atlas's open cards and Undo go by day number, and the days have moved.
      await PendingAgentActionModel.deleteMany({ tripId: id }).catch(() => {});
      if (newFirst) setImmediate(() => fetchImageForTrip(id, first, 0, req.user as any));
      if (saved.origin && saved.transitEstimate === undefined)
        setImmediate(() => refreshTransitEstimate(id));
    }
    socketService.broadcastMutation(id, { type: "trip-updated", data: saved }, userId);
    if (changed) {
      await notifyTripParticipants(saved, userId, {
        type: "trip-updated",
        title: "The cities changed",
        message: `Your trip is now ${plan.places.map((p) => `${short(p.name)} (${p.days} ${p.days === 1 ? "day" : "days"})`).join(", ")}.`,
        link: `/app/trips/${id}?tab=itinerary`,
        tripId: id,
        groupKey: `trip-updated:${id}`,
      });
    }
    res.json({
      trip: attachMyVoteToTrip(stripOwnerInviteFields(saved, userId), userId),
      moved: stops === "delete" ? [] : plan.lost,
    });
    return;
  }
  throw new ConflictError("The trip changed while you were saving. Nothing was lost; try again.");
});
