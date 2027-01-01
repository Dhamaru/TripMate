import { Server as SocketIOServer, Socket } from "socket.io";
import { Server as HTTPServer } from "http";
import { log } from "../utils/log";
import jwt from "jsonwebtoken";
import { config } from "../config";
import { isValidObjectId } from "mongoose";
import { TripModel, SessionModel, UserModel } from "@shared/schema";
import {
  shouldSanitizeTripForUser,
  opaqueMemberId,
  sanitizeTripForGuest,
  sanitizeItineraryForGuest,
  isOut,
} from "../utils/tripSanitizer";

interface UserPresence {
  userId: string;
  userName: string;
  avatar?: string;
  lastSeen: number;
  // One user can have the trip open in several tabs; they stay "present"
  // until the last of those sockets leaves.
  sockets: Set<string>;
}

interface AuthenticatedSocket extends Socket {
  userId?: string;
}

/** The trip a client's message names, if any. */
const tripIdIn = (message: unknown): string | null => {
  const id = (message as { tripId?: unknown } | null | undefined)?.tripId;
  return typeof id === "string" ? id : null;
};

export class SocketService {
  private static instance: SocketService;
  private io: SocketIOServer | null = null;
  private presence: Map<string, Map<string, UserPresence>> = new Map();

  private constructor() {}

  public static getInstance(): SocketService {
    if (!SocketService.instance) {
      SocketService.instance = new SocketService();
    }
    return SocketService.instance;
  }

  public init(server: HTTPServer) {
    this.io = new SocketIOServer(server, {
      cors: {
        origin: config.FRONTEND_URL || (config.NODE_ENV === "production" ? false : "*"),
        methods: ["GET", "POST"],
        credentials: true,
      },
    });

    // Auth middleware — reject invalid tokens, allow missing (public/guest connections)
    this.io.use(async (socket: AuthenticatedSocket, next) => {
      // The client never sets handshake.auth.token — the JWT lives in
      // an httpOnly "token" cookie (set in auth.controller.ts), which
      // socket.io does receive on the handshake request but does not
      // parse into handshake.auth. Without this fallback every
      // connection was treated as an unauthenticated guest, so
      // join-trip always rejected and real-time collaboration never
      // worked for any signed-in user.
      const cookieHeader = socket.handshake.headers.cookie ?? "";
      const cookieToken = cookieHeader.match(/(?:^|;\s*)token=([^;]+)/)?.[1];
      const token = socket.handshake.auth?.token ?? cookieToken;
      if (!token) {
        // No token — unauthenticated connection allowed (read-only / public trip view)
        return next();
      }
      try {
        const decoded = jwt.verify(token, config.JWT_SECRET, { algorithms: ["HS256"] }) as {
          sub: string;
          sid?: string;
          isRoomGuest?: boolean;
        };
        // requireAuth/optionalAuth both check SessionModel for
        // revocation on every HTTP request — a socket connection
        // skipped that entirely, so a signed-out or revoked session's
        // still-valid-looking JWT kept a live WebSocket receiving
        // real-time trip/presence/Atlas events for up to 7 more days.
        if (!decoded.sid) {
          return next(new Error("UNAUTHORIZED"));
        }
        const session = await SessionModel.findOne({ sessionId: decoded.sid })
          .select("revoked expiresAt")
          .lean();
        if (!session || session.revoked || session.expiresAt < new Date()) {
          return next(new Error("UNAUTHORIZED"));
        }
        // Same rule as over HTTP: once a guest has an account, no guest token counts.
        if (
          decoded.isRoomGuest &&
          !(await UserModel.exists({ _id: decoded.sub, isRoomGuest: true }))
        ) {
          return next(new Error("UNAUTHORIZED"));
        }
        socket.userId = decoded.sub;
        socket.data.sessionId = decoded.sid;
        socket.data.isRoomGuest = Boolean(decoded.isRoomGuest);
        next();
      } catch {
        return next(new Error("UNAUTHORIZED"));
      }
    });

    this.io.on("connection", (socket: AuthenticatedSocket) => {
      log(`[Socket] Client connected: ${socket.id} (user: ${socket.userId ?? "guest"})`);

      // A personal room, independent of any trip — lets us push a
      // notification to a user regardless of what page they're on,
      // rather than only to sockets that happened to join a specific
      // trip room. Every authenticated connection gets this for free.
      if (socket.userId) {
        socket.join(`user:${socket.userId}`);
        socket.join(`session:${socket.data.sessionId}`);
      }

      socket.on("join-trip", async (message) => {
        const tripId = tripIdIn(message);
        // Always use server-verified userId from JWT — never trust client payload
        const userId = socket.userId;
        if (!userId) {
          socket.emit("error", { message: "Authentication required to join trip room" });
          return;
        }

        // REST endpoints scope every trip query to owner-or-collaborator,
        // but this room join had no such check — any authenticated user
        // who learned a tripId (a shared link, a screenshot) could listen
        // to another trip's live itinerary/expense/collaborator events.
        // Can't write anything through sockets, but it leaked activity.
        if (!tripId || !isValidObjectId(tripId)) {
          socket.emit("error", { message: "Not authorized to join this trip" });
          return;
        }
        const trip = await TripModel.findOne({
          _id: tripId,
          $or: [{ userId }, { "collaborators.userId": userId }],
        })
          .select("userId collaborators")
          .lean();
        if (!trip) {
          socket.emit("error", { message: "Not authorized to join this trip" });
          return;
        }

        // The socket may have dropped while the checks above awaited.
        if (!socket.connected) return;
        socket.join(`trip:${tripId}`);
        socket.data.restricted = shouldSanitizeTripForUser(
          trip,
          userId,
          Boolean(socket.data.isRoomGuest),
        );
        log(`[Socket] User ${userId} joined trip room: ${tripId}`);

        // Name and avatar come from the account, not the client message
        // (a collaborator could otherwise appear as someone else).
        const me = await UserModel.findById(userId)
          .select("firstName lastName profileImageUrl avatar")
          .lean()
          .catch(() => null);
        const shownName =
          [me?.firstName, me?.lastName].filter(Boolean).join(" ").trim() || "Traveler";
        if (!socket.connected) return;

        if (!this.presence.has(tripId)) {
          this.presence.set(tripId, new Map());
        }
        const prior = this.presence.get(tripId)!.get(userId);
        this.presence.get(tripId)!.set(userId, {
          userId,
          userName: shownName,
          // Uploaded avatars are base64 data URIs; never fan those out to
          // every member. Remote URLs only, otherwise the client shows initials.
          avatar: [me?.avatar, me?.profileImageUrl].find((u) => /^https?:\/\//.test(u ?? "")),
          lastSeen: Date.now(),
          sockets: new Set([...(prior?.sockets ?? []), socket.id]),
        });

        this.broadcastPresence(tripId);
      });

      socket.on("leave-trip", (message) => {
        const tripId = tripIdIn(message);
        if (!tripId) return;
        const userId = socket.userId;
        socket.leave(`trip:${tripId}`);

        if (userId && this.presence.has(tripId)) {
          const members = this.presence.get(tripId)!;
          const me = members.get(userId);
          me?.sockets.delete(socket.id);
          if (!me || me.sockets.size === 0) members.delete(userId);
          // Was leaking one empty inner Map per trip ever viewed, forever
          // -- the outer presence Map only ever grew for the life of the
          // process, since neither this handler nor disconnect below
          // removed the trip's entry once its last viewer left.
          if (members.size === 0) this.presence.delete(tripId);
          this.broadcastPresence(tripId);
        }
      });

      socket.on("disconnect", () => {
        log(`[Socket] Client disconnected: ${socket.id}`);
        // Clean up presence for this socket's user across all rooms
        if (socket.userId) {
          for (const [tripId, members] of this.presence.entries()) {
            const me = members.get(socket.userId);
            if (me?.sockets.delete(socket.id)) {
              if (me.sockets.size === 0) members.delete(socket.userId);
              if (members.size === 0) this.presence.delete(tripId);
              this.broadcastPresence(tripId);
            }
          }
        }
      });
    });
  }

  private broadcastPresence(tripId: string) {
    if (this.io && this.presence.has(tripId)) {
      const members = Array.from(this.presence.get(tripId)!.values()).map(
        ({ sockets: _sockets, ...member }) => member,
      );
      // Some account ids are emails. Everyone gets their own id back as it is
      // and other people's in the form the member list uses for guests.
      for (const id of this.io.sockets.adapter.rooms.get(`trip:${tripId}`) ?? []) {
        const sock = this.io.sockets.sockets.get(id) as AuthenticatedSocket | undefined;
        if (!sock) continue;
        sock.emit(
          "presence-update",
          sock.data.restricted
            ? members.map((m) =>
                m.userId === sock.userId ? m : { ...m, userId: opaqueMemberId(m.userId) },
              )
            : members,
        );
      }
    }
  }

  // Membership and session are only checked when a socket connects or joins,
  // so a removed collaborator or revoked session would otherwise keep getting
  // live trip updates for as long as the tab stays open.
  public removeFromTrip(userId: string, tripId: string, leaving = false) {
    if (!this.io) return;
    // No data in it: their page asks again, hears no, and moves on by itself.
    if (!leaving)
      this.io
        .in(`user:${userId}`)
        .emit("trip-mutation", { type: "collaborators-updated", silent: true });
    this.io.in(`user:${userId}`).socketsLeave(`trip:${tripId}`);
    this.presence.get(tripId)?.delete(userId);
    this.broadcastPresence(tripId);
  }

  public disconnectSession(sessionId: string) {
    this.io?.in(`session:${sessionId}`).disconnectSockets(true);
  }

  public disconnectUser(userId: string) {
    this.io?.in(`user:${userId}`).disconnectSockets(true);
  }

  /** Disconnect every client (graceful shutdown). */
  public close() {
    this.io?.close();
    this.io = null;
  }

  private static readonly ALLOWED_RESTRICTED_MUTATION_TYPES = new Set([
    "trip-updated",
    "collaborators-updated",
    "itinerary-updated",
  ]);

  private async getTripAccessSnapshot(tripId: string, candidateData?: any) {
    if (
      candidateData &&
      typeof candidateData === "object" &&
      !Array.isArray(candidateData) &&
      typeof candidateData.userId === "string" &&
      Array.isArray(candidateData.collaborators)
    ) {
      return candidateData;
    }
    if (!isValidObjectId(tripId)) return null;
    return TripModel.findById(tripId).select("userId collaborators").lean();
  }

  private isMemberOfTrip(trip: any, userId?: string): boolean {
    if (!trip || !userId) return false;
    const uid = String(userId);
    if (String(trip.userId) === uid) return true;
    return Array.isArray(trip.collaborators)
      ? trip.collaborators.some(
          (c: any) => String(c?.userId?._id || c?.userId?.id || c?.userId) === uid,
        )
      : false;
  }

  public broadcastMutation(
    tripId: string,
    mutation: { type: string; data?: any; actorId?: string; silent?: boolean },
    excludeUserId?: string,
  ) {
    void this.dispatchMutation(tripId, mutation, excludeUserId);
  }

  private async dispatchMutation(
    tripId: string,
    mutation: { type: string; data?: any; actorId?: string; silent?: boolean },
    excludeUserId?: string,
  ) {
    if (!this.io) return;
    const room = `trip:${tripId}`;
    const roomSocketIds = this.io.sockets.adapter.rooms.get(room);
    if (!roomSocketIds || roomSocketIds.size === 0) return;

    const tripSnapshot = await this.getTripAccessSnapshot(tripId, mutation.data);
    const isTripPayload =
      mutation.data &&
      typeof mutation.data === "object" &&
      !Array.isArray(mutation.data) &&
      ("destination" in mutation.data ||
        "collaborators" in mutation.data ||
        "expenses" in mutation.data);
    const isItineraryPayload =
      mutation.type === "itinerary-updated" && Array.isArray(mutation.data);

    for (const id of roomSocketIds) {
      const sock = this.io.sockets.sockets.get(id) as AuthenticatedSocket | undefined;
      if (!sock) continue;
      if (excludeUserId && sock.userId === excludeUserId) continue;

      if (tripSnapshot && !this.isMemberOfTrip(tripSnapshot, sock.userId)) {
        sock.leave(room);
        continue;
      }

      // Everyone in the room hears this one, guests too: there is no data in it.
      if (mutation.type === "trip-deleted") {
        sock.emit("trip-mutation", { type: "trip-deleted" });
        continue;
      }

      const isRoomGuest = Boolean(sock.data?.isRoomGuest);
      const restricted = shouldSanitizeTripForUser(tripSnapshot, sock.userId, isRoomGuest);

      sock.data.restricted = restricted;

      // No trip to check against (just deleted): pass on the fact, not the data.
      if (!tripSnapshot && mutation.data !== undefined) continue;

      if (restricted) {
        const actorId = mutation.actorId && opaqueMemberId(mutation.actorId);
        // Deny by default: only allow explicitly permitted room mutation types
        if (!SocketService.ALLOWED_RESTRICTED_MUTATION_TYPES.has(mutation.type)) {
          continue;
        }
        if (isTripPayload) {
          sock.emit("trip-mutation", {
            ...mutation,
            actorId,
            data: sanitizeTripForGuest(mutation.data, sock.userId),
          });
        } else if (isItineraryPayload) {
          sock.emit("trip-mutation", {
            ...mutation,
            actorId,
            data: sanitizeItineraryForGuest(
              mutation.data,
              isOut(tripSnapshot, sock.userId) ? null : sock.userId,
            ),
          });
        }
      } else {
        if (isTripPayload && tripSnapshot && String(tripSnapshot.userId) !== String(sock.userId)) {
          const safeTrip =
            typeof mutation.data?.toJSON === "function"
              ? mutation.data.toJSON()
              : { ...mutation.data };
          delete safeTrip.inviteToken;
          delete safeTrip.inviteEnabled;
          delete safeTrip.inviteExpiresAt;
          sock.emit("trip-mutation", { ...mutation, data: safeTrip });
        } else {
          sock.emit("trip-mutation", mutation);
        }
      }
    }
  }

  public broadcastAtlasThinking(tripId: string, isThinking: boolean) {
    void this.dispatchAtlasThinking(tripId, isThinking);
  }

  private async dispatchAtlasThinking(tripId: string, isThinking: boolean) {
    if (!this.io) return;
    const room = `trip:${tripId}`;
    const roomSocketIds = this.io.sockets.adapter.rooms.get(room);
    if (!roomSocketIds || roomSocketIds.size === 0) return;

    const tripSnapshot = await this.getTripAccessSnapshot(tripId);
    for (const id of roomSocketIds) {
      const sock = this.io.sockets.sockets.get(id) as AuthenticatedSocket | undefined;
      if (!sock) continue;
      if (tripSnapshot && !this.isMemberOfTrip(tripSnapshot, sock.userId)) continue;
      if (shouldSanitizeTripForUser(tripSnapshot, sock.userId, Boolean(sock.data?.isRoomGuest))) {
        continue;
      }
      sock.emit("atlas-thinking", { isThinking });
    }
  }

  // Push a notification to every connection a user currently has open
  // (any tab, any page) — the DB row is the source of truth (so it shows
  // up on next load / other devices too); this just makes it appear live
  // without a reload for whoever's online right now.
  public pushNotification(
    userId: string,
    notification: {
      id: string;
      type: string;
      title: string;
      message: string;
      link?: string;
      count?: number;
      grouped?: boolean;
      createdAt: string;
    },
  ) {
    if (!this.io) return;
    this.io.to(`user:${userId}`).emit("notification", notification);
  }

  // Read-state changed on one of the user's devices — tell the others so
  // the bell badge doesn't go stale until a reload. `id` is a notification
  // id, or "all" for mark-all-read.
  public pushNotificationRead(userId: string, id: string | "all") {
    if (!this.io) return;
    this.io.to(`user:${userId}`).emit("notification-read", { id });
  }

  // Same idea as pushNotificationRead — a notification deleted (or
  // cleared) on one device shouldn't linger in another tab's list until
  // its next reload. `id` is a notification id, an array of ids (bulk
  // delete), or "all" (clear all).
  public pushNotificationDeleted(userId: string, id: string | string[] | "all") {
    if (!this.io) return;
    this.io.to(`user:${userId}`).emit("notification-deleted", { id });
  }
}

export const socketService = SocketService.getInstance();
