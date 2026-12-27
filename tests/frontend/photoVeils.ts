import fs from "node:fs";

const veils = (file: string) =>
  [...fs.readFileSync(file, "utf8").matchAll(/veil: ([\d.]+)/g)].map((m) => Number(m[1]));

export const PHOTOS = {
  /** For a photo we know nothing about. */
  any: veils("client/src/lib/tripPhoto.ts")[0],
  /** The lightest one, measured against that photo's own sky. */
  lowest: Math.min(...veils("client/src/lib/destinationPhoto.ts")),
};
