import mongoose from "mongoose";
import { connectDB } from "../db";
import { refuseProduction } from "./refuseProduction";

async function clearDatabase() {
  refuseProduction("db:clear");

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
