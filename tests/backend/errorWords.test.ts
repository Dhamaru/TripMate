/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { errorHandler } from "../../server/middleware/errorHandler.middleware";
import { config } from "../../server/config";

vi.mock("../../server/services/errorReporting", () => ({ reportError: vi.fn() }));
const answer = (err: any) => {
  const res: any = { status: vi.fn(() => res), json: vi.fn(() => res) };
  const was = config.NODE_ENV;
  config.NODE_ENV = "production";
  errorHandler(err, { originalUrl: "/x", method: "GET" } as any, res, vi.fn());
  config.NODE_ENV = was;
  return [res.status.mock.calls[0][0], res.json.mock.calls[0][0].error];
};
const OURS = "Something went wrong on our side. Please try again.";

it("never shows people a provider's or a developer's words", () => {
  expect(answer(new Error("Cannot read properties of undefined"))).toEqual([500, OURS]);
  const provider = Object.assign(new Error("429 status code (no body)"), { status: 429 });
  expect(answer(provider)).toEqual([500, OURS]);
});
it("still explains a request that was too big, or a broken address", () => {
  const big = Object.assign(new Error("request entity too large"), { status: 413, expose: true });
  expect(answer(big)).toEqual([413, "request entity too large"]);
  expect(answer(Object.assign(new URIError("Failed to decode"), { status: 400 }))[0]).toBe(400);
});
