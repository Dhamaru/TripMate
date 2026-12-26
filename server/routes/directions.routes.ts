import { Router, type Response } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.middleware";
import { placeTypingLimiters, routeLimiters } from "../middleware/rateLimit.middleware";
import { drivingRoute, OrsError, suggestPlaces } from "../services/openRouteService";
import { asyncHandler } from "../middleware/asyncHandler";
import { BadRequestError } from "../errors";

const router = Router();

/** Sends what `find` finds, or in plain words why it couldn't. */
const answer = async (res: Response, find: Promise<unknown>) => {
  try {
    res.json(await find);
  } catch (err) {
    if (!(err instanceof OrsError)) throw err;
    res.status(err.status).json({ success: false, message: err.message });
  }
};

const point = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});
const routeBody = z.object({ from: point, to: point });
const suggestBody = z.object({
  text: z.string().trim().min(3).max(200),
  near: point.nullish(),
});

// Both are POST so where someone is never lands in an address or an access log.

/**
 * @swagger
 * /directions:
 *   post:
 *     tags: [Maps]
 *     summary: Driving route from a point to a place, with turns (openrouteservice)
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200: { description: "line, metres, seconds and steps" }
 *       422: { description: No road route there }
 *       429: { description: Too many requests }
 *       503: { description: ORS_API_KEY is not set }
 */
router.post(
  "/",
  requireAuth,
  ...routeLimiters,
  asyncHandler(async (req, res) => {
    const body = routeBody.safeParse(req.body);
    if (!body.success) throw new BadRequestError("Send where you are and where you're going");
    await answer(res, drivingRoute(body.data.from, body.data.to));
  }),
);

/**
 * @swagger
 * /directions/places:
 *   post:
 *     tags: [Maps]
 *     summary: Places matching what's typed, in the same country as `near`, nearest first
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200: { description: items and the country searched }
 *       503: { description: ORS_API_KEY is not set }
 */
router.post(
  "/places",
  requireAuth,
  ...placeTypingLimiters,
  asyncHandler(async (req, res) => {
    const body = suggestBody.safeParse(req.body);
    if (!body.success) throw new BadRequestError("Type at least three letters");
    await answer(res, suggestPlaces(body.data.text, body.data.near ?? null));
  }),
);

export default router;
