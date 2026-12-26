/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { translateText } from "../../server/controllers/tools.controller";

const send = (body: unknown) =>
  new Promise<any>((done) => (translateText as any)({ body }, { json: done }, done));

it.each([
  ["nothing", ""],
  ["only spaces", "   "],
  ["something that isn't text", { $ne: 1 }],
  ["more than a letter's worth", "a".repeat(2001)],
])("never pays to translate %s", async (_what, text) => {
  const out = vi.spyOn(globalThis, "fetch");
  expect((await send({ text, targetLang: "fr" })).statusCode).toBe(400);
  expect(out).not.toHaveBeenCalled();
  out.mockRestore();
});
