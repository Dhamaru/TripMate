import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { config } from "../config";
import { bump } from "../services/billedQuota";

const rateLimitResponse = (retryAfter: number) => ({
  success: false,
  code: "RATE_LIMITED",
  error: "Too many requests",
  retryAfter,
});

// express-rate-limit's in-memory store is a per-process singleton, scoped
// to wherever the limiter object itself was created — but vitest runs many
// test files inside a shared worker process, and each file's `import {app}
// from '../../server/index'` resolves to the SAME cached module instance
// (Node dedupes imports by resolved path within one process). That means
// every limiter below was accumulating hits across the WHOLE test suite,
// not per file, and whichever request happened to land on the Nth hit of
// its window tripped a 429 — a different, seemingly-unrelated test failing
// almost at random depending on file/test execution order (confirmed live:
// the same "should delete a trip" request got a 429 with an empty body on
// a fresh CI run and on repeated local reruns, while the actual route
// logic was untouched and correct). Multiplying every ceiling way up in
// test env keeps the header/shape/wiring of each limiter genuinely
// exercised, without a large shared test suite ever realistically hitting
// the relaxed ceiling — matching the precedent authLimiter already set.
const testMultiplier = (max: number) => (config.NODE_ENV === "test" ? max * 100 : max);

export const generalLimiter = rateLimit({
  windowMs: config.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000,
  max: testMultiplier(config.RATE_LIMIT_MAX ?? 1000),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json(rateLimitResponse(15 * 60)),
  // This limiter is mounted as app.use("/api", generalLimiter)
  // (server/index.ts) — Express strips exactly the matched mount path
  // from req.path before calling any middleware mounted with a path,
  // plain function or Router alike (confirmed empirically, not assumed:
  // a request to /api/v1/health arrives here with req.path === "/v1/
  // health", not the full path and not further stripped to "/health").
  // So the health-check segment always has exactly one of these prefixes
  // still on it, depending on which mount (/api/v1 or the /api/tools
  // back-compat alias) a healthcheck route is reached through — strip
  // that one prefix before matching the bare segment.
  skip: (req) => {
    const path = (req.path ?? "").replace(/^\/(?:v1|tools)/, "");
    return (
      path.startsWith("/health") ||
      path.startsWith("/ping") ||
      path.startsWith("/liveness") ||
      path.startsWith("/readiness") ||
      path.startsWith("/version")
    );
  },
});

// Proxy limiter for external API pass-through routes (weather, places)
export const apiProxyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: testMultiplier(60),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json(rateLimitResponse(60)),
});

const perPerson = (seconds: number, max: number) =>
  rateLimit({
    windowMs: seconds * 1000,
    max: testMultiplier(max),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => String(req.user?._id || ipKeyGenerator(req.ip || "unknown")),
    handler: (req, res) => res.status(429).json(rateLimitResponse(seconds)),
  });

// openrouteservice gives the whole app 40 routes a minute and 2,000 a day, and 100
// and 3,000 place lookups, so no one person may use them up. Counted per account,
// a minute and a day at a time.
const orsLimiters = (aMinute: number, aDay: number) =>
  [
    [60, aMinute],
    [24 * 60 * 60, aDay],
  ].map(([seconds, max]) => perPerson(seconds, max));
export const routeLimiters = orsLimiters(8, 200);
export const placeTypingLimiters = orsLimiters(30, 400);
export const pushTestLimiter = perPerson(60, 5);

// Auth limiters. These used to be one shared bucket of 5 requests per 15
// minutes per IP covering signup, signin, guest and password reset, with
// successful requests counted too: signing up, signing out and mistyping
// once locked the correct password out (live-reproduced 2026-11-04), and a
// household on one connection hit it constantly. Each route now has its own
// budget, and sign-in counts only failures, per IP and email together.
const authLimit = (minutes: number, max: number, extra: Parameters<typeof rateLimit>[0] = {}) =>
  rateLimit({
    windowMs: minutes * 60 * 1000,
    max: config.NODE_ENV === "test" ? 1000 : max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({
        ...rateLimitResponse(minutes * 60),
        error: `Too many attempts. Please wait ${minutes} minutes and try again.`,
      }),
    ...extra,
  });

export const signinLimiter = authLimit(15, 5, {
  skipSuccessfulRequests: true,
  keyGenerator: (req) =>
    `${ipKeyGenerator(req.ip || "unknown")}:${String(req.body?.email || "")
      .toLowerCase()
      .trim()}`,
});
// Failures per IP across all emails: the per-email limiter above alone let
// one IP try passwords against any number of accounts.
export const signinIpLimiter = authLimit(15, 30, { skipSuccessfulRequests: true });
export const signupLimiter = authLimit(60, 10);
export const guestLimiter = authLimit(60, 10);
export const passwordResetLimiter = authLimit(15, 5);

/** Each account's daily share of Atlas. */
const dailyAi = (cost: number) => async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id;
  if (!userId || mongoose.connection.readyState !== 1) return next();
  try {
    if ((await bump(`ai:user:${userId}`, cost)) <= config.AI_DAILY_USER_MAX) return next();
  } catch (err) {
    return next(err);
  }
  const day = 24 * 60 * 60;
  res.status(429).json({
    ...rateLimitResponse(day - (Math.floor(Date.now() / 1000) % day)),
    error: "You've reached today's limit for Atlas. Please try again tomorrow.",
  });
};

const aiPerMinute = rateLimit({
  windowMs: config.AI_RATE_LIMIT_WINDOW_MS ?? 60 * 1000,
  max: testMultiplier(config.AI_RATE_LIMIT_MAX ?? 20),
  handler: (req, res) => res.status(429).json(rateLimitResponse(60)),
});

export const aiLimiter = [aiPerMinute, dailyAi(1)];

const generationPerHour = rateLimit({
  windowMs: config.GENERATION_RATE_LIMIT_WINDOW_MS ?? 60 * 60 * 1000,
  max: testMultiplier(config.GENERATION_RATE_LIMIT_MAX ?? 5),
  handler: (req, res) => res.status(429).json(rateLimitResponse(60 * 60)),
});

export const generationLimiter = [generationPerHour, dailyAi(10)];

// /places/photo makes one billed Google Places Photo call per request, on
// an unauthenticated route — sharing the 60/min apiProxyLimiter with plain
// search meant an attacker with N source IPs could rack up 60N billed
// upstream calls a minute against TripMate's Google billing account with no
// account required. Tighter, dedicated ceiling since this specific route is
// the actually-expensive one, not the search/text-only routes it shares a
// mount with.
export const placesPhotoLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: testMultiplier(20),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json(rateLimitResponse(60)),
});

// "Import My Plan" (parse-schedule) — express-rate-limit's default
// keyGenerator is per-IP, which every other limiter in this file also
// uses; fine for anonymous/proxy-abuse protection, but this route sits
// behind requireAuth specifically to bound cost per SIGNED-IN user, not
// per network address (two users behind one office/campus NAT would
// otherwise share one 3-request budget; one user across two devices
// would get two). Keyed on the authenticated user id instead.
const importPerMinute = rateLimit({
  windowMs: 60 * 1000,
  max: testMultiplier(3),
  standardHeaders: true,
  legacyHeaders: false,
  // ipKeyGenerator normalizes an IPv6 address before it's used as a key —
  // a raw one otherwise fails express-rate-limit's own validation
  // (ERR_ERL_KEY_GEN_IPV6), since different IPv6 representations of the
  // same address would silently bypass the limit. This route sits
  // behind requireAuth, so req.user is normally present; the IP fallback
  // only matters if that ever isn't true.
  keyGenerator: (req) => req.user?._id || ipKeyGenerator(req.ip || "unknown"),
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      code: "RATE_LIMITED",
      error: "Please wait before generating another plan.",
      retryAfter: 60,
    }),
});

export const importPlanLimiter = [importPerMinute, dailyAi(5)];

// POST /feedback is unauthenticated by design (a bug reporter shouldn't need
// an account) and accepts an arbitrary `email` it then sends a confirmation
// to — acceptance-review finding: bounded only by the shared 100/15min
// generalLimiter, that's an open relay for spamming arbitrary third-party
// addresses from TripMate's own transactional sender. A real bug reporter
// never needs more than a couple of submissions in an hour.
export const feedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: testMultiplier(5),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json(rateLimitResponse(60 * 60)),
});

// Each invite emails and notifies a real person and reveals whether an
// email has an account, so cap invites per signed-in user.
export const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: testMultiplier(20),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?._id || ipKeyGenerator(req.ip || "unknown"),
  handler: (req, res) =>
    res.status(429).json({
      ...rateLimitResponse(60 * 60),
      error: "You've sent a lot of invites. Please try again in an hour.",
    }),
});

// Trip hero "refresh image": its own budget per user, separate from the
// photo proxy (sharing one counter let browsing photos block a refresh).
export const tripImageLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: testMultiplier(6),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?._id || ipKeyGenerator(req.ip || "unknown"),
  handler: (req, res) =>
    res
      .status(429)
      .json({ ...rateLimitResponse(60), error: "Please wait a minute before refreshing again." }),
});

export const invitePreviewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: testMultiplier(120),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      ...rateLimitResponse(15 * 60),
      error: "Too many invite preview requests. Please wait a moment and try again.",
    }),
});

export const inviteTokenJoinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: testMultiplier(20),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.params.inviteToken || "unknown"),
  handler: (req, res) =>
    res.status(429).json({
      ...rateLimitResponse(15 * 60),
      error: "Too many joins for this invite link. Please wait a moment and try again.",
    }),
});

export const inviteIpJoinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: testMultiplier(45),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      ...rateLimitResponse(15 * 60),
      error: "Too many join attempts from this network. Please wait a moment and try again.",
    }),
});
