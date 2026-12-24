import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import { SessionModel } from "@shared/schema";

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
  { method: "GET", pattern: /^\/v1\/trips$/ },
  { method: "GET", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+$/ },
  { method: "POST", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+\/itinerary\/vote$/ },
  { method: "GET", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+\/collaborators$/ },
  { method: "DELETE", pattern: /^\/v1\/trips\/[A-Za-z0-9_-]+\/collaborators\/[^/]+$/ },
  { method: "GET", pattern: /^\/v1\/trips\/invite\/[A-Za-z0-9_-]+$/ },
  { method: "POST", pattern: /^\/v1\/trips\/invite\/[A-Za-z0-9_-]+\/join$/ },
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

    if (!decoded.sid) {
      return res.status(401).json({ error: "Session expired, please sign in again" });
    }

    const session = await SessionModel.findOne({ sessionId: decoded.sid })
      .select("revoked expiresAt")
      .lean();
    if (!session || session.revoked || session.expiresAt.getTime() < Date.now()) {
      return res.status(401).json({ error: "Session expired, please sign in again" });
    }

    if (!isRoomGuestRouteAllowed(req.method, req.path)) {
      return res.status(403).json({
        error: "Create a free account to use this feature",
        code: "ROOM_GUEST_RESTRICTED",
      });
    }

    return next();
  } catch {
    // Invalid/expired JWTs fall through so route-level requireAuth handles 401
    return next();
  }
}
