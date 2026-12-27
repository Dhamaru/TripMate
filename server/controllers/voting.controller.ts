import { Request, Response } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { BadRequestError } from "../errors";
import { closeNow, decideStop, setDeadline } from "../services/voting";

// Organiser only: each of these looks the trip up by its owner.
const by = (req: Request) => [req.params.id, String(req.user!._id)] as const;

export const putDeadline = asyncHandler(async (req: Request, res: Response) => {
  const closesAt: Date | null = req.body.closesAt;
  if (closesAt && closesAt.getTime() <= Date.now())
    throw new BadRequestError("Pick a time that hasn't passed.");
  await setDeadline(...by(req), closesAt);
  res.json({ ok: true });
});

export const closeVoting = asyncHandler(async (req: Request, res: Response) => {
  await closeNow(...by(req));
  res.json({ ok: true });
});

export const decide = asyncHandler(async (req: Request, res: Response) => {
  await decideStop(...by(req), req.body.activityId, req.body.keep);
  res.json({ ok: true });
});
