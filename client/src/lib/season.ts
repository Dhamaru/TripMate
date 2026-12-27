export const SEASONS = ["Summer", "Winter", "Spring", "Autumn"] as const;
export type Season = (typeof SEASONS)[number];

const NORTH: Season[] = ["Winter", "Spring", "Summer", "Autumn"]; // from December, by threes

/** The season to pack for: warm all year between the tropics, by the month elsewhere. */
export function seasonFor(lat?: number, start?: string | Date | null): Season {
  const date = start ? new Date(start) : null;
  if (!Number.isFinite(lat) || Math.abs(lat!) <= 23.5) return "Summer";
  if (!date || Number.isNaN(date.getTime())) return "Summer";
  // Trip dates are whole days in UTC. South of the equator it's the other half of the year.
  const month = date.getUTCMonth() + (lat! < 0 ? 6 : 0);
  return NORTH[Math.floor(((month + 1) % 12) / 3)];
}
