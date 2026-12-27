import { Request, Response, NextFunction } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { PushSubscriptionModel } from "@shared/schema";
import { config } from "../config";
import { BadRequestError, NotFoundError } from "../errors";

export const getVapidPublicKey = (_req: Request, res: Response) => {
  // Not a secret — the public key is meant to travel to every browser
  // that subscribes (that's literally what the Push API does with it).
  res.json({ publicKey: config.VAPID_PUBLIC_KEY || null });
};

// The server POSTs to this URL on every notification, so it must only ever be
// a real browser push service, never an address the client picked.
const PUSH_HOSTS =
  /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

export function isPushServiceUrl(endpoint: unknown): boolean {
  try {
    const url = new URL(String(endpoint));
    return url.protocol === "https:" && PUSH_HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

export const subscribe = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = String(req.user?._id || req.user?.id);
  const { endpoint, keys } = req.body?.subscription || req.body || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    throw new BadRequestError("A valid push subscription (endpoint + keys) is required");
  }
  if (!isPushServiceUrl(endpoint)) {
    throw new BadRequestError("Unsupported push service");
  }
  // Atomic: only the owning user may update an existing endpoint; never
  // reassign an endpoint that belongs to another user.
  const updated = await PushSubscriptionModel.findOneAndUpdate(
    { endpoint, userId },
    { $set: { keys: { p256dh: keys.p256dh, auth: keys.auth } } },
    { returnDocument: "after" },
  );
  if (!updated) {
    try {
      await PushSubscriptionModel.create({
        userId,
        endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
      });
    } catch (err: any) {
      if (err?.code === 11000) {
        // Endpoint exists but not for this user (or lost a same-user race).
        // Retry same-user update once; otherwise refuse without leaking owner.
        const raced = await PushSubscriptionModel.findOneAndUpdate(
          { endpoint, userId },
          { $set: { keys: { p256dh: keys.p256dh, auth: keys.auth } } },
          { returnDocument: "after" },
        );
        if (!raced) throw new BadRequestError("Could not save push subscription");
      } else {
        throw err;
      }
    }
  }
  res.status(201).json({ ok: true });
});

/** 404 when this device isn't signed up, so it can sign up again and retry. */
export const test = asyncHandler(async (req: Request, res: Response) => {
  // Loaded here: push.ts imports this file.
  const { sendTest } = await import("../push");
  const sent = await sendTest(String(req.user?._id || req.user?.id), String(req.body?.endpoint));
  if (!sent) throw new NotFoundError("This device didn't get it");
  res.json({ ok: true });
});

export const unsubscribe = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = String(req.user?._id || req.user?.id);
  const { endpoint } = req.body || {};
  if (!endpoint) throw new BadRequestError("endpoint is required");
  await PushSubscriptionModel.deleteOne({ endpoint, userId });
  res.json({ ok: true });
});
