import { z } from "zod";
import "dotenv/config";
import crypto from "crypto";

// A random-per-process default instead of a fixed string — the old default
// ("your-jwt-secret-key") is a known, public value (it's right here in the
// repo). Any dev/CI/staging environment that forgot to set a real secret
// was silently signing every JWT with a string anyone can find on GitHub;
// production is already guarded (throws below), but non-production
// environments deserve better than a guessable default too.
const randomSecret = () => crypto.randomBytes(32).toString("hex");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(5000),
  MONGODB_URI: z.string().min(1),
  // Every non-Google/Gemini LLM provider this codebase has tried (OpenAI,
  // NVIDIA, Groq, OpenRouter) has been removed — Atlas and the trip
  // planner run entirely on Gemini now (via its OpenAI-compatible
  // endpoint, using the `openai` SDK as a transport, not real OpenAI).
  GEMINI_API_KEY: z.string().optional().default(""),
  GOOGLE_API_KEY: z.string().optional(),
  SESSION_SECRET: z.string().default(randomSecret),
  JWT_SECRET: z.string().default(randomSecret),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  FRONTEND_URL: z.string().optional(),
  BACKEND_URL: z.string().optional(),
  OPENWEATHER_API_KEY: z.string().optional(),
  // Live directions and place suggestions (services/openRouteService.ts). Unset:
  // both say so, and Google Maps links still work.
  ORS_API_KEY: z.string().trim().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_FROM_EMAIL: z.string().optional(),
  // No default: a personal address must never live in this public repo.
  // email.ts skips the admin notification when it is unset.
  ADMIN_EMAIL: z.string().optional(),
  // Address given to free outside services (Nominatim, Wikipedia, MyMemory)
  // so they can reach the app's owner. Optional: see USER_AGENT below and the
  // MyMemory fallback in AiUtilitiesService.ts for what happens without it.
  CONTACT_EMAIL: z.string().trim().optional(),
  // Service-to-service secret for the automated feedback-triage routine —
  // deliberately NOT a user login, so no account password ever has to sit
  // in a scheduled cloud-agent's stored config. Unset by default so the
  // admin feedback endpoints fail closed until this is explicitly set.
  ADMIN_SECRET: z.string().optional(),
  // Web push (server/push.ts). Generated once with web-push's
  // generateVAPIDKeys() — see desktop/.updater-secret for the equivalent
  // pattern with the desktop app's signing key. Optional: push is a no-op
  // (not a crash) when unset, same fail-soft posture as every other
  // optional provider key in this file.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  // Error reporting (services/errorReporting.ts). Unset: nothing is sent.
  SENTRY_DSN: z.string().trim().optional(),
  BODY_JSON_LIMIT: z.string().default("1mb"),
  BODY_URLENCODED_LIMIT: z.string().default("1mb"),
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  RATE_LIMIT_MAX: z.coerce.number().optional(),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().optional(),
  AI_RATE_LIMIT_MAX: z.coerce.number().optional(),
  AI_RATE_LIMIT_WINDOW_MS: z.coerce.number().optional(),
  GENERATION_RATE_LIMIT_MAX: z.coerce.number().optional(),
  GENERATION_RATE_LIMIT_WINDOW_MS: z.coerce.number().optional(),
  // z.coerce.boolean() turned the string "false" into true.
  CSRF_ENABLED: z.preprocess(
    (v) => (typeof v === "string" ? !/^(false|0|no|off)$/i.test(v.trim()) : v),
    z.boolean().optional(),
  ),
  // Account-wide lock across all IPs; the per-IP+account limiter on
  // /auth/signin (5 failures) stops a single guesser well before this.
  ACCOUNT_LOCK_MAX_ATTEMPTS: z.coerce.number().default(20),
  ACCOUNT_LOCK_DURATION_MS: z.coerce.number().default(15 * 60 * 1000),
  // Daily ceilings on billed Google (Places/Translate) calls; see server/services/billedQuota.ts.
  GOOGLE_DAILY_USER_MAX: z.coerce.number().default(300),
  GOOGLE_DAILY_GUEST_MAX: z.coerce.number().default(40),
  GOOGLE_DAILY_GLOBAL_MAX: z.coerce.number().default(5000),
  // Atlas requests per account a day. A generated plan counts as 10, a pasted one as 5.
  AI_DAILY_USER_MAX: z.coerce.number().default(300),
  // Trip photos share the ceilings above with planning, so they stop long before it.
  GOOGLE_DAILY_PHOTO_MAX: z.coerce.number().default(40),
});

const processEnv = {
  ...process.env,
  // Standardize names
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || process.env.Google_Gemini_Key,
  GOOGLE_API_KEY:
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_PLACES_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY,
};

const _config = envSchema.parse(processEnv);

// Nominatim and Wikipedia ask callers to identify the app and say how to
// reach it. The site address does that when no contact email is set.
const contact = _config.CONTACT_EMAIL || _config.FRONTEND_URL;

const derivedConfig = {
  USER_AGENT: contact ? `TripMate/2.0.0 (${contact})` : "TripMate/2.0.0",
  CSRF_ENABLED: _config.CSRF_ENABLED ?? _config.NODE_ENV !== "test",
};

// Transition placeholders to mandatory for production. Checks the RAW env
// var, not _config's already-defaulted value — since the default is now a
// random-per-process string (not a fixed known one), checking _config here
// would never catch a genuinely-unset var in production, it'd just silently
// run on a secret that's regenerated (and every existing JWT invalidated)
// on every single restart.
if (_config.NODE_ENV === "production") {
  const missingSecrets = [];

  if (!process.env.SESSION_SECRET) {
    missingSecrets.push("SESSION_SECRET");
  }

  if (!process.env.JWT_SECRET) {
    missingSecrets.push("JWT_SECRET");
  }

  if (missingSecrets.length > 0) {
    throw new Error(
      `CRITICAL: Missing or insecure secrets in production: ${missingSecrets.join(", ")}. ` +
        `You MUST set these environment variables to unique, secure strings.`,
    );
  }
}

export const config = { ..._config, ...derivedConfig };
export default config;
