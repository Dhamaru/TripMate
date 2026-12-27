import { Request, Response, NextFunction } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { NotificationModel, UserModel } from "@shared/schema";
import { NOTIFICATION_TYPES } from "@shared/constants";
import { BadRequestError } from "../errors";
import { socketService } from "../services/SocketService";

const PAGE_SIZE = 50;

export const getNotifications = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = String(req.user?._id || req.user?.id);
    // `before` (an ISO createdAt) lets the client page further back once
    // it's already loaded a page — without this, the 50-item cap on a
    // single query silently drops everything older once a user accumulates
    // more than 50 notifications.
    const before = req.query.before ? new Date(String(req.query.before)) : null;
    const query: Record<string, unknown> = { userId };
    if (before && !isNaN(before.getTime())) {
      query.createdAt = { $lt: before };
    }
    // Optional filters — ?read=unread and ?type=itinerary-updated
    if (req.query.read === "unread") query.read = false;
    if (req.query.read === "read") query.read = true;
    if (req.query.type) query.type = String(req.query.type);

    // Fetch one extra to know if there's another page without a false
    // positive when the total is an exact multiple of PAGE_SIZE.
    const rows = await NotificationModel.find(query)
      .sort({ createdAt: -1 })
      .limit(PAGE_SIZE + 1);
    const hasMore = rows.length > PAGE_SIZE;
    const notifications = hasMore ? rows.slice(0, PAGE_SIZE) : rows;

    const unreadCount = await NotificationModel.countDocuments({ userId, read: false });
    res.json({ notifications, unreadCount, hasMore });
  },
);

/** Switches one kind on or off for the person asking. */
export const setNotificationKind = asyncHandler(async (req: Request, res: Response) => {
  const userId = String(req.user?._id || req.user?.id);
  const { type, on } = req.body ?? {};
  if (!NOTIFICATION_TYPES.some((t) => t.value === type) || typeof on !== "boolean") {
    throw new BadRequestError("Pick a kind of notification, and on or off");
  }
  const user = await UserModel.findByIdAndUpdate(
    userId,
    { [on ? "$pull" : "$addToSet"]: { mutedNotificationTypes: type } },
    { returnDocument: "after" },
  ).select("mutedNotificationTypes");
  res.json({ mutedNotificationTypes: user?.mutedNotificationTypes ?? [] });
});

export const markNotificationRead = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = String(req.user?._id || req.user?.id);
    const { id } = req.params;
    const notification = await NotificationModel.findOneAndUpdate(
      { _id: id, userId },
      { read: true, readAt: new Date() },
      { returnDocument: "after" },
    );
    if (!notification) return res.status(404).json({ error: "Notification not found" });
    socketService.pushNotificationRead(userId, id);
    res.json(notification);
  },
);

export const markAllNotificationsRead = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = String(req.user?._id || req.user?.id);
    await NotificationModel.updateMany({ userId, read: false }, { read: true, readAt: new Date() });
    socketService.pushNotificationRead(userId, "all");
    res.json({ ok: true });
  },
);

// Notifications are never auto-expired or silently pruned — they persist
// until the user explicitly removes them. This is the one path that does.
export const deleteNotification = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = String(req.user?._id || req.user?.id);
    const { id } = req.params;
    const deleted = await NotificationModel.findOneAndDelete({ _id: id, userId });
    if (!deleted) return res.status(404).json({ error: "Notification not found" });
    socketService.pushNotificationDeleted(userId, id);
    res.json({ ok: true });
  },
);

// One endpoint for both "delete these selected ones" and "clear all" —
// `ids` deletes exactly that set (still scoped to the caller's own
// userId, so an id belonging to someone else is silently a no-op rather
// than an IDOR delete); omitting it clears everything.
export const deleteNotifications = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = String(req.user?._id || req.user?.id);
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]).map(String) : null;
    const query: Record<string, unknown> = { userId };
    if (ids && ids.length > 0) query._id = { $in: ids };

    const result = await NotificationModel.deleteMany(query);
    socketService.pushNotificationDeleted(userId, ids && ids.length > 0 ? ids : "all");
    res.json({ ok: true, deletedCount: result.deletedCount });
  },
);
