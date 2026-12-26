import { BadRequestError } from "../errors";

/** New accounts and guests must have ticked both boxes. Returns when, to keep with them. */
export function requireConsent(body: unknown): Date {
  const { over18, agreed } = (body ?? {}) as Record<string, unknown>;
  if (over18 !== true || agreed !== true)
    throw new BadRequestError(
      "Tick that you're 18 or over and agree to the terms and privacy policy. Don't see the boxes? Reload the page.",
    );
  return new Date();
}
