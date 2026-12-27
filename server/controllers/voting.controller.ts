import { Request, Response } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { BadRequestError } from "../errors";
import { TripModel } from "@shared/schema";
import { closeNow, decideStop, setDeadline } from "../services/voting";
import { tripZone } from "../services/tripClock";

// Organiser only: each of these looks the trip up by its owner.
const by = (req: Request) => [req.params.id, String(req.user!._id)] as const;

export const putDeadline = asyncHandler(async (req: Request, res: Response) => {
  const closesAt: Date | null = req.body.closesAt;
  if (closesAt && closesAt.getTime() <= Date.now())
    throw new BadRequestError("Pick a time that hasn't passed.");
  await setDeadline(...by(req), closesAt);
  res.json({ ok: true });
  // Known by the time the vote closes: whether a price is for one person or everyone.
  setImmediate(async () => {
    const trip = await TripModel.findById(req.params.id)
      .select("+timeZone")
      .catch(() => null);
    if (trip) await tripZone(trip as any);
  });
});

export const closeVoting = asyncHandler(async (req: Request, res: Response) => {
  await closeNow(...by(req));
  res.json({ ok: true });
});

export const decide = asyncHandler(async (req: Request, res: Response) => {
  await decideStop(...by(req), req.body.activityId, req.body.keep);
  res.json({ ok: true });
});
