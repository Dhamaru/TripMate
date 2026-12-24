// RBAC helper for trip-scoped Atlas tools.
// Single source of truth for trip access checks (handlers, API routes, Socket.io later).
// Role hierarchy: viewer < editor < owner (trip.userId === userId)

import { TripModel } from "@shared/schema";
import { shouldSanitizeTripForUser } from "../../utils/tripSanitizer";

export type TripRole = "viewer" | "editor" | "owner";

export interface TripAccessResult {
  trip: any;
  role: TripRole;
  isOwner: boolean;
}

export const roleRank: Record<TripRole, number> = { viewer: 1, editor: 2, owner: 3 };

function isSafeId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("$")) return false;
  if (trimmed.includes(".") || trimmed.includes("\0")) return false;
  return /^[A-Za-z0-9_-]{1,128}$/.test(trimmed);
}

export function assertSafeId(value: unknown, fieldName: string): string {
  if (!isSafeId(value)) throw new Error(`Invalid ${fieldName}`);
  return value.trim();
}

export function getTripRoleForUser(trip: any, userId: string): TripRole | null {
  if (!trip || !isSafeId(userId)) return null;
  const uid = userId.trim();
  if (trip.userId === uid) return "owner";
  if (Array.isArray(trip.collaborators) && trip.collaborators.some((c: any) => c?.userId === uid && c?.role === "editor")) return "editor";
  if (Array.isArray(trip.collaborators) && trip.collaborators.some((c: any) => c?.userId === uid && c?.role === "viewer")) return "viewer";
  return null;
}

export function checkTripAccessFromDoc(trip: any, userId: string, minRole: TripRole = "viewer"): TripAccessResult | null {
  const role = getTripRoleForUser(trip, userId);
  if (!role) return null;
  if (roleRank[role] < roleRank[minRole]) return null;
  // Friends who joined by invite only to vote see the room, never the budget,
  // notes or expenses that Atlas and the tools work from.
  if (shouldSanitizeTripForUser(trip, userId.trim())) return null;
  return { trip, role, isOwner: role === "owner" };
}

/**
 * DB lookup + role check in one step.
 * Returns null if access is denied or inputs are invalid.
 */
export async function requireTripAccessAsync(
  userId: string,
  tripId: string,
  minRole: TripRole = "viewer",
  tripModel: any = TripModel,
): Promise<TripAccessResult | null> {
  if (!isSafeId(userId) || !isSafeId(tripId)) return null;
  const trip = await tripModel.findOne({ _id: tripId.trim() });
  if (!trip) return null;
  return checkTripAccessFromDoc(trip, userId, minRole);
}
