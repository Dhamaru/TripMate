import { config } from "../config";

/**
 * For scripts that wipe or overwrite data: throws unless this is clearly not
 * production. There is deliberately no override. The database name falls back
 * the same way connectMongo does, so leaving it unset counts as production.
 */
export function refuseProduction(script: string) {
  const dbName = process.env.MONGODB_DB_NAME || "tripmate";
  if (config.NODE_ENV === "production" || dbName === "tripmate") {
    throw new Error(
      `[${script}] Refusing to run: NODE_ENV is "${config.NODE_ENV}" and the database is "${dbName}". ` +
        `This script never runs in production or against the "tripmate" database.`,
    );
  }
}
