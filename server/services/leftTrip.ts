import { createHash } from "crypto";
import type { Request, Response } from "express";
import { TripModel, UserModel } from "@shared/schema";
import { config } from "../config";

/**
 * Someone who leaves a trip, or is taken off it, can't come back through the link
 * it had then, unless the organiser allows it. An account is known by its id. A
 * nickname guest has nothing left to be known by, so their browser keeps a code
 * instead: it says nothing about them or the trip, and only matches the record.
 */
const COOKIE = "left_trips";
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const idsOf = (req: Request): string[] =>
  String(req.cookies?.[COOKIE] ?? "")
    .split(".")
    .filter((id) => /^[\w-]{21}$/.test(id));

/** Always the same for one person, and says nothing about who they are. */
const markOf = (userId: string) =>
  createHash("sha256").update(`left:${userId}`).digest("base64url").slice(0, 21);

/**
 * Lets this browser be recognised later. Done on joining, because someone the
 * organiser removes isn't there to be handed anything when it happens.
 */
export function rememberHere(req: Request, res: Response, userId: string) {
  const mark = markOf(userId);
  const others = idsOf(req).filter((id) => id !== mark);
  const isLocal = req.hostname === "localhost" || req.hostname === "127.0.0.1";
  res.cookie(COOKIE, [...others, mark].slice(-40).join("."), {
    httpOnly: true,
    secure: config.NODE_ENV === "production" && !isLocal,
    sameSite: "lax",
    maxAge: YEAR_MS,
    path: "/",
  });
}

/** Closes the link for someone, in the same write that takes them off the trip. */
export async function closeLink(trip: any, userId: string) {
  if (!trip.inviteToken) return {};
  const user = await UserModel.findById(userId).select("firstName isRoomGuest").lean();
  const entry = {
    id: markOf(userId),
    userId,
    name: user?.firstName || "Guest",
    guest: Boolean((user as any)?.isRoomGuest),
    token: trip.inviteToken,
    at: new Date(),
  };
  return { $push: { left: { $each: [entry], $slice: -200 } } };
}

/** Is the link the trip has now closed to this visitor? `trip` needs `+left`. */
export function hasLeft(req: Request, trip: any): boolean {
  const user = req.user as any;
  const uid = user ? String(user._id ?? user.id) : "";
  const on = [trip.userId, ...(trip.collaborators ?? []).map((c: any) => c.userId)].map(String);
  if (uid && on.includes(uid)) return false;
  const ids = idsOf(req);
  // On a shared computer, someone else's account isn't the account that left.
  const unnamed = !uid || Boolean(user.isRoomGuest);
  return (trip.left ?? []).some(
    (l: any) =>
      l.token === trip.inviteToken &&
      ((uid && l.userId === uid) || (ids.includes(l.id) && (l.guest || unnamed))),
  );
}

/** The same question for the page itself, before any of it is sent. */
export async function hasLeftThrough(req: Request, inviteToken: string): Promise<boolean> {
  const trip = await TripModel.findOne({ inviteToken, inviteEnabled: true })
    .select("userId collaborators.userId inviteToken left")
    .lean();
  return Boolean(trip) && hasLeft(req, trip);
}
