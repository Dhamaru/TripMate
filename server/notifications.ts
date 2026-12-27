import { NotificationModel, UserModel } from "@shared/schema";
import { FRIEND_NOTIFICATION_TYPES } from "@shared/constants";
import { socketService } from "./services/SocketService";

interface CreateNotificationInput {
  userId: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  tripId?: string;
  actorName?: string;
  /** When set, a burst of the same key within GROUP_WINDOW_MS collapses
   *  into a single row (count bumped) instead of N rows / N toasts. */
  groupKey?: string;
}

const NOTIF_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const GROUP_WINDOW_MS = 30 * 60 * 1000; // 30 min

/** About the group, so not for someone who said they can't make it. */
const GROUP_NEWS = new Set(["trip-reminder", "vote-updated", "member-status"]);

/** Writes the notification to the DB (source of truth, survives reloads/
 * other devices) and pushes it live over the socket. Skips both if the
 * recipient muted this type — enforced here, the single choke point.
 * If `groupKey` is set and a recent unread row with the same key exists,
 * that row is bumped instead of creating a new one. Returns null when
 * muted, the doc otherwise. */
export async function notifyUser(input: CreateNotificationInput) {
  const recipient = await UserModel.findById(input.userId)
    .select("mutedNotificationTypes isRoomGuest")
    .lean();
  if ((recipient as any)?.isRoomGuest && !FRIEND_NOTIFICATION_TYPES.includes(input.type)) {
    return null;
  }
  if (recipient?.mutedNotificationTypes?.includes(input.type)) {
    return null;
  }

  const expiresAt = new Date(Date.now() + NOTIF_TTL_MS);

  if (input.groupKey) {
    const since = new Date(Date.now() - GROUP_WINDOW_MS);
    const existing = await NotificationModel.findOneAndUpdate(
      {
        userId: input.userId,
        groupKey: input.groupKey,
        read: false,
        createdAt: { $gt: since },
      },
      {
        $inc: { count: 1 },
        $set: {
          title: input.title,
          message: input.message,
          link: input.link,
          actorName: input.actorName,
          expiresAt,
        },
      },
      { returnDocument: "after", sort: { createdAt: -1 } },
    );
    if (existing) {
      socketService.pushNotification(input.userId, {
        id: existing.id,
        type: existing.type,
        title: existing.title,
        message: existing.message,
        link: existing.link,
        count: existing.count,
        grouped: true,
        createdAt: existing.createdAt.toISOString(),
      });
      return existing;
    }
  }

  const doc = await NotificationModel.create({ ...input, expiresAt });
  socketService.pushNotification(input.userId, {
    id: doc.id,
    type: doc.type,
    title: doc.title,
    message: doc.message,
    link: doc.link,
    count: doc.count,
    createdAt: doc.createdAt.toISOString(),
  });
  return doc;
}

interface TripParticipants {
  userId: string; // owner
  collaborators?: { userId: string; role?: string; joinedVia?: string; out?: boolean }[];
}

type TripNews = Omit<CreateNotificationInput, "userId">;

/**
 * Notifies everyone on a trip (owner + collaborators) except the person who
 * caused the event. Friends who joined by invite to vote only get the kinds in
 * FRIEND_NOTIFICATION_TYPES, in the words of `forFriends` when it's given;
 * null means it isn't for them at all.
 */
export async function notifyTripParticipants(
  trip: TripParticipants,
  actorUserId: string,
  notif: TripNews,
  {
    forFriends,
    alsoSkip,
    only,
  }: { forFriends?: Partial<TripNews> | null; alsoSkip?: string; only?: string } = {},
) {
  const people = (trip.collaborators ?? []).filter((c) => !(c.out && GROUP_NEWS.has(notif.type)));
  const friends = new Set(
    people
      .filter((c) => c.joinedVia === "invite" && (c.role || "viewer") === "viewer")
      .map((c) => String(c.userId)),
  );
  if (forFriends !== undefined) {
    // A nickname guest is a friend whatever their role says.
    const guests = await UserModel.find({
      _id: { $in: people.map((c) => String(c.userId)) },
      isRoomGuest: true,
    }).distinct("_id");
    guests.forEach((id) => friends.add(String(id)));
  }
  const everyone = new Set([String(trip.userId), ...people.map((c) => String(c.userId))]);
  everyone.delete(String(actorUserId));
  if (alsoSkip) everyone.delete(alsoSkip);

  await Promise.all(
    [...everyone].map((userId) => {
      if (only && userId !== only) return null;
      if (!friends.has(userId)) return notifyUser({ ...notif, userId });
      if (forFriends === null || !FRIEND_NOTIFICATION_TYPES.includes(notif.type)) return null;
      return notifyUser({ ...notif, ...forFriends, userId });
    }),
  );
}

const nameOf = async (userId: string) =>
  (await UserModel.findById(userId).select("firstName").lean())?.firstName || "A friend";

/** Tells someone they were put on a trip. */
export async function tellAdded(userId: string, byId: string, trip: any, role?: string) {
  const by = await UserModel.findById(byId).select("firstName lastName").lean();
  const name = [by?.firstName, by?.lastName].filter(Boolean).join(" ") || "A friend";
  const tripId = String(trip._id);
  await notifyUser({
    userId,
    type: "collaborator-invite",
    title: "Added to a trip",
    message: `${name} added you as ${role === "viewer" ? "a viewer" : "an editor"} on their trip to ${trip.destination || "somewhere new"}.`,
    link: `/app/trips/${tripId}?tab=itinerary`,
    tripId,
  });
}

const MEMBER_NEWS = {
  joined: ["joined the trip", "joined your trip to"],
  out: ["can't make it", "can't make it to"],
  back: ["is back in", "is back in for"],
  left: ["left the trip", "left your trip to"],
};

/** Tells the group who joined, dropped out, came back or left. Never the person it's about. */
export async function tellGroupAboutMember(
  trip: any,
  personId: string,
  what: keyof typeof MEMBER_NEWS,
  actorId = personId,
) {
  try {
    const name = await nameOf(personId);
    const tripId = String(trip._id);
    await notifyTripParticipants(
      trip,
      actorId,
      {
        type: "member-status",
        title: `${name} ${MEMBER_NEWS[what][0]}`,
        message: `${name} ${MEMBER_NEWS[what][1]} ${trip.destination}.`,
        link: `/app/trips/${tripId}?tab=itinerary`,
        tripId,
        actorName: name,
        // Going back and forth keeps one unread note per person.
        groupKey: `${what === "joined" ? "member-joined" : "member-status"}:${tripId}:${personId}`,
      },
      { alsoSkip: personId },
    );
  } catch (e: any) {
    console.error("[Notifications] group not told about a member:", e?.message);
  }
}

// ponytail: in memory, so a restart can let one extra note through.
const votedLately = new Map<string, number>();

/** Tells the group someone is voting: once a visit, not once a stop. */
export async function tellGroupAboutVote(trip: any, voterId: string) {
  const tripId = String(trip._id);
  const key = `${tripId}:${voterId}`;
  const now = Date.now();
  if (now - (votedLately.get(key) ?? 0) < GROUP_WINDOW_MS) return;
  for (const [k, at] of votedLately) if (now - at >= GROUP_WINDOW_MS) votedLately.delete(k);
  votedLately.set(key, now);
  try {
    const name = await nameOf(voterId);
    await notifyTripParticipants(trip, voterId, {
      type: "vote-updated",
      title: `${name} voted`,
      message: `${name} voted on the plan for ${trip.destination}.`,
      link: `/app/trips/${tripId}?tab=itinerary`,
      tripId,
      actorName: name,
    });
  } catch (e: any) {
    console.error("[Notifications] group not told about a vote:", e?.message);
  }
}
