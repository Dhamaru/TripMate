import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import { SessionModel, UserModel } from "@shared/schema";
import { renewRoomGuestSession } from "../controllers/auth.controller";

interface AllowlistRule {
  method: string;
  pattern: RegExp;
}

/**
 * Explicit allowlist for room-guest accounts (`isRoomGuest: true`).
 * Any API route not matched here (including any route added in the future)
 * is denied with 403 by default. App-level "Continue as guest" accounts
 * (`isGuest: true`, `isRoomGuest: false`) are NOT restricted here.
 */
const ROOM_GUEST_ALLOWLIST: AllowlistRule[] = [
  { method: "GET", pattern: /^\/v1\/auth\/csrf$/ },
  { method: "GET", pattern: /^\/v1\/auth\/profile$/ },
  { method: "GET", pattern: /^\/v1\/auth\/user$/ },
  { method: "POST", pattern: /^\/v1\/auth\/signout$/ },
  // Turns this guest into an account, or moves their place to the one they have.
  { method: "POST", pattern: /^\/v1\/auth\/(signup|signin|forgot-password|reset-password)$/ },
  { method: "GET", pattern: /^\/v1\/auth\/(providers|google|google\/callback)$/ },
  { method: "GET", pattern: /^\/v1\/trips$/ },
  { method: "GET", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+$/ },
  { method: "POST", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+\/itinerary\/vote$/ },
  { method: "GET", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+\/collaborators$/ },
  { method: "DELETE", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+\/collaborators\/[^/]+$/ },
  { method: "PUT", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+\/collaborators\/[^/]+\/out$/ },
  { method: "GET", pattern: /^\/v1\/trips\/invite\/[A-Za-z0-9_-]+$/ },
  { method: "POST", pattern: /^\/v1\/trips\/invite\/[A-Za-z0-9_-]+\/join$/ },
  // Trip reminders on their phone, and which kinds they want. Not the list itself.
  { method: "GET", pattern: /^\/v1\/push\/vapid-public-key$/ },
  { method: "POST", pattern: /^\/v1\/push\/(subscribe|unsubscribe|test)$/ },
  { method: "PUT", pattern: /^\/v1\/notifications\/kinds$/ },
  { method: "GET", pattern: /^\/v1\/places\/photo$/ },
  { method: "GET", pattern: /^\/v1\/public\/stats$/ },
  { method: "GET", pattern: /^\/v1\/public\/top-destinations$/ },
];

export function isRoomGuestRouteAllowed(method: string, path: string): boolean {
  const upperMethod = method.toUpperCase();
  return ROOM_GUEST_ALLOWLIST.some(
    (rule) => rule.method === upperMethod && rule.pattern.test(path),
  );
}

export async function blockRoomGuestsExceptAllowlist(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const token = req.cookies?.token ?? req.headers.authorization?.replace("Bearer ", "");
    if (!token) return next();

    const decoded = jwt.verify(token, config.JWT_SECRET, { algorithms: ["HS256"] }) as {
      sub?: string;
      sid?: string;
      isRoomGuest?: boolean;
    };

    if (!decoded?.isRoomGuest) {
      return next();
    }

    const [session, stillGuest] = await Promise.all([
      decoded.sid
        ? SessionModel.findOne({ sessionId: decoded.sid }).select("revoked expiresAt").lean()
        : null,
      // Once they have an account, no old guest cookie counts, revoked or not.
      UserModel.exists({ _id: decoded.sub, isRoomGuest: true }),
    ]);
    if (!session || !stillGuest || session.revoked || session.expiresAt.getTime() < Date.now()) {
      // A dead session is nobody: anything private still answers 401, but the
      // cookie mustn't stop its owner opening an invite and joining again.
      if (req.cookies) delete req.cookies.token;
      delete req.headers.authorization;
      return next();
    }

    if (!isRoomGuestRouteAllowed(req.method, req.path)) {
      return res.status(403).json({
        error: "Create a free account to use this feature",
        code: "ROOM_GUEST_RESTRICTED",
      });
    }

    if (decoded.sub) {
      await renewRoomGuestSession(req, res, {
        userId: decoded.sub,
        sessionId: decoded.sid!,
        expiresAt: session.expiresAt,
      }).catch((e) => console.error("[roomGuest] session renewal failed:", e));
    }

    return next();
  } catch (err) {
    // Invalid/expired JWTs fall through so route-level requireAuth handles 401.
    // Anything else, like a database error, must not wave a guest past the list.
    return err instanceof jwt.JsonWebTokenError ? next() : next(err);
  }
}
