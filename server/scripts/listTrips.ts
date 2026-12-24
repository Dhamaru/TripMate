// Prints the first five trips. Read-only: it must never change a trip.
import { connectDB } from "../db";
import { TripModel } from "@shared/schema";

async function list() {
    await connectDB();
    const trips = await TripModel.find({}).limit(5);
    console.log("Found trips:");
    for (const t of trips) {
        console.log(`- ID: ${t._id}, Destination: ${t.destination}, userId: ${t.userId}, isPublic: ${t.isPublic}, shareId: ${t.shareId}`);
    }
    process.exit(0);
}

list().catch(console.error);
