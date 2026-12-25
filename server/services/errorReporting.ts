// Sends server errors, and crashes the browser reports to us, to Sentry. Off
// unless SENTRY_DSN is set. The browser never talks to Sentry itself, so
// Sentry sees no traveller's IP address, cookies or device.
//
// Every event is rebuilt from a short list of fields (see `strip`): anything
// not listed there is never sent, whatever a future Sentry version collects.

import type { ErrorEvent, NodeOptions } from "@sentry/node";
import { config } from "../config";
import { pagePattern } from "@shared/pagePattern";

let sentry: typeof import("@sentry/node") | undefined;

/** Removes anything that could be about a person from an error's text. */
export function scrub(text: unknown): string {
  return String(text ?? "")
    .replace(/\b[a-z][a-z+.-]*:\/\/\S+/gi, "[link]")
    .replace(/"[^"]*("|$)/g, '"…"')
    .replace(/\{[^]*(\}|$)/g, "{…}")
    .replace(/[^\s@'(<]+(@|%40)[^\s@'>)]+/gi, "[email]")
    .replace(/\/(join|share|trips|journal|invite)\/[^\s/'")]+/g, "/$1/:id")
    .replace(/\b(bearer|key|token|secret|password)\b(\s*[=:]\s*|\s+)\S+/gi, "$1 [hidden]")
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "[ip]")
    .replace(/(?:[0-9a-f]{1,4}:){3,}[0-9a-f:]*/gi, "[ip]")
    .replace(/\b(?=[\w-]*\d)[\w-]{10,}/g, "[id]")
    .replace(/\+?\d[\d\s-]{6,}\d/g, "[number]")
    .slice(0, 300);
}

const file = (name?: string) =>
  name
    ?.split(/[?#]/)[0]
    .replace(/\\/g, "/")
    .replace(/^.*?\/(?=(?:dist|server|shared|node_modules|assets)\/)/, "");

export function strip(event: ErrorEvent): ErrorEvent {
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    release: event.release,
    tags: {
      where: String(event.tags?.where ?? "server"),
      page: String(event.tags?.page ?? ""),
    },
    exception: {
      values: event.exception?.values?.map((v) => ({
        type: scrub(v.type),
        value: scrub(v.value),
        stacktrace: {
          frames: v.stacktrace?.frames?.map((f) => ({
            filename: file(f.filename),
            function: f.function,
            lineno: f.lineno,
            colno: f.colno,
            in_app: f.in_app,
          })),
        },
      })),
    },
  };
}

export async function startErrorReporting(dsn = config.SENTRY_DSN, extra: NodeOptions = {}) {
  if (!dsn) return;
  try {
    const sdk = await import("@sentry/node");
    sdk.init({
      dsn,
      environment: config.NODE_ENV,
      release: process.env.RENDER_GIT_COMMIT,
      // Nothing automatic: no request data, breadcrumbs, timings or sessions.
      defaultIntegrations: false,
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [] },
      maxBreadcrumbs: 0,
      beforeSend: strip,
      ...extra,
    });
    sentry = sdk;
  } catch (e) {
    console.error("[errorReporting] not started:", (e as Error).message);
  }
}

export function reportError(err: unknown, page = "") {
  sentry?.captureException(err instanceof Error ? err : new Error(String(err)), {
    tags: { where: "server", page: pagePattern(page) },
  });
}

// Anyone can post to the browser log route, so it can't be allowed to use up
// the monthly allowance.
// ponytail: per process, resets on restart; fine for one instance.
const HOURLY_BROWSER_MAX = 20;
let hour = 0;
let sent = 0;

export function reportBrowserCrash(payload: any) {
  const now = Math.floor(Date.now() / 3600000);
  if (now !== hour) [hour, sent] = [now, 0];
  if (!sentry || ++sent > HOURLY_BROWSER_MAX) return;
  const err = new Error(String(payload?.error ?? "").slice(0, 500));
  err.name = "BrowserError";
  err.stack = String(payload?.stack ?? "").slice(0, 5000);
  sentry.captureException(err, {
    tags: { where: "browser", page: pagePattern(String(payload?.page ?? "")) },
  });
}

export const flushErrors = async () => void (await sentry?.flush(1500).catch(() => false));
