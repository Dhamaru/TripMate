/**
 * One-off cleanup: delete guest accounts (isGuest: true) and all their
 * cascaded data. Mirrors the deleteAccount cascade in auth.controller.ts.
 *
 *   Dry run (default):  npx tsx server/scripts/delete-guest-users.ts
 *   Apply:              npx tsx server/scripts/delete-guest-users.ts --apply
 *
 * --apply asks for the database name and deletes nothing unless it matches.
 * Room guests (joined by invite, or sitting in someone's trip) are kept
 * unless --include-room-guests is given.
 */
import "dotenv/config";
import { createInterface } from "readline";
import { pathToFileURL } from "url";
import mongoose from "mongoose";
import { config } from "../config";
import {
  UserModel,
  TripModel,
  JournalEntryModel,
  PackingListModel,
  PackingListTemplateModel,
  AtlasConversationModel,
  NotificationModel,
  FeedbackModel,
  SessionModel,
  MapPinModel,
  connectMongo,
} from "@shared/schema";
import { AgentJob } from "../models/AgentJob";
import { TripSuggestion } from "../models/TripSuggestion";
import { UserMemoryModel } from "../services/UserMemoryService";
import { deleteUserData } from "../services/deleteUserData";

/** Asks at the keyboard. Closed input (no one there) counts as no answer. */
function askDatabaseName(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.once("close", () => resolve(""));
    rl.question("\nType the name of the database to delete from: ", (answer) => {
      resolve(answer);
      rl.close();
    });
  });
}

export async function deleteGuests(args: string[], ask: () => Promise<string> = askDatabaseName) {
  // Plain mongoose.connect() here previously connected to the driver's
  // default db ("test"), not the "tripmate" db the app actually uses (that
  // dbName is set inside connectMongo, shared/schema.ts) — the script always
  // reported "Found 0 guest account(s)" against production data as a result.
  await connectMongo(config.MONGODB_URI!);

  const roomGuest = {
    $or: [
      { isRoomGuest: true },
      { _id: { $in: await TripModel.distinct("collaborators.userId") } },
    ],
  };
  const includeRoomGuests = args.includes("--include-room-guests");
  const guests = await UserModel.find({
    isGuest: true,
    ...(includeRoomGuests ? {} : { $nor: roomGuest.$or }),
  })
    .select("_id")
    .lean();
  const roomGuests = await UserModel.countDocuments({ isGuest: true, ...roomGuest });
  console.log(`Found ${guests.length} guest account(s) to delete.`);
  console.log(`Room guests: ${roomGuests}, ${includeRoomGuests ? "INCLUDED" : "kept"}.`);
  if (guests.length === 0) {
    await mongoose.disconnect();
    return;
  }

  const ids = guests.map((g) => String(g._id));

  const counts = Object.fromEntries(
    await Promise.all(
      (
        [
          ["trips", TripModel],
          ["journalEntries", JournalEntryModel],
          ["packingLists", PackingListModel],
          ["packingTemplates", PackingListTemplateModel],
          ["atlasConversations", AtlasConversationModel],
          ["notifications", NotificationModel],
          ["feedback", FeedbackModel],
          ["sessions", SessionModel],
          ["mapPins", MapPinModel],
          ["agentJobs", AgentJob],
          ["tripSuggestions", TripSuggestion],
          ["userMemories", UserMemoryModel],
        ] as const
      ).map(async ([name, model]) => [
        name,
        await (model as any).countDocuments({ userId: { $in: ids } }),
      ]),
    ),
  );
  console.log("Cascaded data to remove:", counts);
  const collabTrips = await TripModel.countDocuments({ "collaborators.userId": { $in: ids } });
  console.log(`Guest ids sitting in other trips' collaborator lists: ${collabTrips}`);

  if (!args.includes("--apply")) {
    console.log("\nDRY RUN — nothing deleted. Re-run with --apply to execute.");
    await mongoose.disconnect();
    return;
  }

  if ((await ask()).trim() !== mongoose.connection.name) {
    await mongoose.disconnect();
    throw new Error("That isn't the connected database's name. Nothing deleted.");
  }

  console.log("\nApplying…");
  // Same cascade as account deletion and the daily guest purge.
  for (const id of ids) await deleteUserData(id);
  console.log(`Deleted ${ids.length} guest account(s) and their data.`);

  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  deleteGuests(process.argv.slice(2)).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
