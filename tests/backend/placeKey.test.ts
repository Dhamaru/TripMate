import { expect, it } from "vitest";
import { placeKey } from "../../server/utils/placeKey";

it("ignores a postcode, and nothing else", () => {
  const same = (a: string, b: string) => placeKey(a) === placeKey(b);
  expect(
    same("Mahabaleshwar, Maharashtra, 412806, India", "Mahabaleshwar, Maharashtra, India"),
  ).toBe(true);
  expect(same("Kochi, Kerala 682001, India", "Kochi,  kerala, India")).toBe(true);
  expect(same("Rampur, Bareilly, India", "Rampur, Sitapur, India")).toBe(false);
  expect(same("695001, Kerala, India", "695002, Kerala, India")).toBe(false);
  expect(same("MG Road, 12345 Main Street, India", "MG Road, 54321 Main Street, India")).toBe(
    false,
  );
});
