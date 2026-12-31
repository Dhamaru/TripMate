import crypto from "crypto";
import { hasCities, type Place } from "@shared/places";
import { votingView } from "./votingView";

function toPlain(doc: any): any {
  if (!doc) return doc;
  return typeof doc.toJSON === "function" ? doc.toJSON() : { ...doc };
}

export function opaqueMemberId(rawId: unknown): string {
  const s = String(rawId || "");
  if (!s) return "";
  if (!s.includes("@")) return s;
  return `member_${crypto.createHash("sha256").update(s).digest("hex").slice(0, 12)}`;
}

/**
 * Determines whether a user should receive the sanitized Trip Room view.
 * Based on BOTH account type (`isRoomGuest`) AND how they joined (`joinedVia === "invite"`
 * while still at `role === "viewer"`). Upgrading an invited user to `editor` unlocks
 * the normal collaborator view.
 */
export function shouldSanitizeTripForUser(
  trip: any,
  userId?: string | null,
  isRoomGuest?: boolean,
): boolean {
  if (isRoomGuest) return true;
  if (!trip || !userId) return false;
  const uid = String(userId);
  if (String(trip.userId) === uid) return false;
  const collab = Array.isArray(trip.collaborators)
    ? trip.collaborators.find(
        (c: any) => String(c?.userId?._id || c?.userId?.id || c?.userId) === uid,
      )
    : null;
  if (!collab) return false;
  return collab.joinedVia === "invite" && collab.role === "viewer";
}

/**
 * Mongo filter for people who may read everything on a trip: the owner and
 * members, but not a friend who only joined by invite to vote. The query twin
 * of `shouldSanitizeTripForUser`; use it for budgets, journals and packing.
 */
export function fullTripReadFilter(viewerId: unknown) {
  const userId = String(viewerId);
  return {
    $or: [
      { userId },
      {
        collaborators: {
          $elemMatch: {
            userId,
            $or: [{ joinedVia: { $ne: "invite" } }, { role: { $ne: "viewer" } }],
          },
        },
      },
    ],
  };
}

/**
 * Whether this viewer has said they can't make it. Their kept votes aren't in
 * the counts then, so they're shown as not voting.
 */
export function isOut(trip: any, userId?: string | null): boolean {
  return Boolean(
    userId &&
    Array.isArray(trip?.collaborators) &&
    trip.collaborators.some(
      (c: any) => c?.out && String(c.userId?._id || c.userId?.id || c.userId) === String(userId),
    ),
  );
}

export function sanitizeItineraryForGuest(itinerary: any, viewerUserId?: string | null): any[] {
  if (!Array.isArray(itinerary)) return [];
  return itinerary.map((day: any) => ({
    day: day?.day,
    dayIndex: day?.dayIndex,
    ...(day?.date ? { date: day.date } : {}),
    activities: (Array.isArray(day?.activities) ? day.activities : []).map(
      stopForGuest(viewerUserId),
    ),
  }));
}

/** Names and days only: what the group pays between cities is for members. */
export const citiesForGuest = (trip: any) =>
  hasCities(trip)
    ? { places: trip.places.map(({ id, name, days }: Place) => ({ id, name, days })) }
    : {};

/** A stop as a guest sees it: what and when, the counts, and their own vote. */
const stopForGuest = (viewerUserId?: string | null) => {
  const voteKey = viewerUserId ? Buffer.from(String(viewerUserId)).toString("base64url") : null;
  return (a: any) => {
    const rawVote = voteKey && a?.userVotes ? a.userVotes[voteKey] : 0;
    const myVote = rawVote === 1 || rawVote === -1 ? rawVote : 0;
    return {
      id: a?.id,
      title: a?.title,
      placeName: a?.placeName,
      time: a?.time,
      type: a?.type,
      votes: typeof a?.votes === "number" ? a.votes : 0,
      ...(Array.isArray(a?.vibeSignals) ? { vibeSignals: a.vibeSignals } : {}),
      myVote,
    };
  };
};

export function sanitizeCollaboratorsForGuest(
  collaborators: any,
  viewerUserId?: string | null,
): any[] {
  if (!Array.isArray(collaborators)) return [];
  const uid = viewerUserId ? String(viewerUserId) : "";

  return collaborators.map((col: any) => {
    const rawUser = col?.userId;
    const isPopulated = rawUser && typeof rawUser === "object";
    const rawId = isPopulated ? rawUser.id || rawUser._id : rawUser;
    const safeId = opaqueMemberId(rawId);
    const isSelf = Boolean(uid && String(rawId) === uid);

    return {
      role: col?.role || "viewer",
      joinedVia: col?.joinedVia || "email",
      joinedAt: col?.joinedAt,
      ...(col?.out ? { out: true } : {}),
      isSelf,
      userId: isPopulated
        ? {
            id: safeId,
            firstName: rawUser.firstName || "Guest",
            ...(rawUser.lastName ? { lastName: rawUser.lastName } : {}),
            ...(rawUser.avatar ? { avatar: rawUser.avatar } : {}),
            ...(rawUser.profileImageUrl ? { profileImageUrl: rawUser.profileImageUrl } : {}),
          }
        : safeId,
    };
  });
}

/**
 * Strict allowlist serializer for guests and invite-joined viewers.
 * Strips owner userId, emails, expenses, budget, notes, shareId, inviteToken,
 * activity costs/notes, and userVotes maps.
 */
export function sanitizeTripForGuest(trip: any, viewerUserId?: string | null): any {
  const plain = toPlain(trip);
  if (!plain) return plain;
  const voter = isOut(plain, viewerUserId) ? null : viewerUserId;

  return {
    id: plain.id || String(plain._id || ""),
    destination: plain.destination,
    days: plain.days,
    ...citiesForGuest(plain),
    ...(plain.startDate ? { startDate: plain.startDate } : {}),
    ...(plain.endDate ? { endDate: plain.endDate } : {}),
    groupSize: plain.groupSize,
    travelStyle: plain.travelStyle,
    currency: plain.currency,
    ...(plain.imageUrl ? { imageUrl: plain.imageUrl } : {}),
    ...(plain.imageCaption ? { imageCaption: plain.imageCaption } : {}),
    ...(plain.imageCredit ? { imageCredit: plain.imageCredit } : {}),
    status: plain.status,
    myRole: "viewer",
    itinerary: sanitizeItineraryForGuest(plain.itinerary, voter),
    ...votingView(plain, stopForGuest(voter)),
    collaborators: sanitizeCollaboratorsForGuest(plain.collaborators, viewerUserId),
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

export function attachMyVoteToTrip(trip: any, viewerUserId?: string | null): any {
  const plain = toPlain(trip);
  if (!plain || !viewerUserId) return plain;
  const out = isOut(plain, viewerUserId);
  const voteKey = Buffer.from(String(viewerUserId)).toString("base64url");
  const withMine = (a: any) => {
    const rawVote = !out && a?.userVotes ? a.userVotes[voteKey] : 0;
    const myVote = rawVote === 1 || rawVote === -1 ? rawVote : 0;
    return { ...a, myVote };
  };
  const { voting: _raw, ...rest } = plain;
  Object.assign(rest, votingView(plain, withMine));
  if (!Array.isArray(rest.itinerary)) return rest;
  rest.itinerary = rest.itinerary.map((day: any) => ({
    ...day,
    activities: (Array.isArray(day?.activities) ? day.activities : []).map(withMine),
  }));
  return rest;
}
