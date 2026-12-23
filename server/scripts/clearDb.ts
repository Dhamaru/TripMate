import mongoose from "mongoose";
import { config } from "../config";
import { connectDB } from "../db";

async function clearDatabase() {
  // Guard: refuse to clear into the production database unless explicitly allowed.
  if (config.MONGODB_DB_NAME === "tripmate") {
    if (config.NODE_ENV === "production" && process.env.ALLOW_PROD_DB_DESTRUCTIVE === "true") {
      console.warn(
        "[db:clear] WARNING: Clearing production database 'tripmate'. Set ALLOW_PROD_DB_DESTRUCTIVE=true to confirm.",
      );
    } else if (config.NODE_ENV !== "production") {
      console.error(
        "[db:clear] Refusing to clear production database 'tripmate' in ${config.NODE_ENV} environment. Set ALLOW_PROD_DB_DESTRUCTIVE=true and NODE_ENV=production to override.",
      );
      process.exit(1);
    }
  }
  // Existing production guard
  if (config.NODE_ENV === "production" && process.env.FORCE_DB_CLEAR !== "1") {
    console.error(
      "[db:clear] Refusing to run with NODE_ENV=production. Set FORCE_DB_CLEAR=1 to override.",
    );
    process.exit(1);
  }

  console.log("Starting database cleanup...");

  await connectDB();

  const collections = mongoose.connection.collections;

  for (const key in collections) {
    const collection = collections[key];
    console.log(`Clearing collection: ${key}`);
    await collection.deleteMany({});
  }

  console.log("Database cleanup completed successfully.");
  process.exit(0);
}

clearDatabase().catch((err) => {
  console.error("Error clearing database:", err);
  process.exit(1);
});
