/** @vitest-environment node */
// Runs both scripts against a throwaway in-memory database.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { connectDB, closeDB, clearDB } from "../helpers/db";
import { TripModel, UserModel } from "../../shared/schema";
import { deleteGuests } from "../../server/scripts/delete-guest-users";

beforeAll(connectDB);
afterAll(async () => {
  vi.restoreAllMocks();
  await closeDB();
});

let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  await clearDB();
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  // The scripts hang up when done; these tests still need the connection.
  vi.spyOn(mongoose, "disconnect").mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

const trip = (extra: Record<string, unknown>) =>
  TripModel.create({ userId: "real", days: 3, groupSize: 2, ...extra } as any);

describe("listTrips", () => {
  it("lists trips and changes nothing", async () => {
    await trip({ destination: "Paris" });
    await trip({ destination: "Goa" });
    const before = await TripModel.find().lean();
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

    await import("../../server/scripts/listTrips");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));

    expect(log.mock.calls.flat().join("\n")).toContain("Destination: Paris");
    expect(await TripModel.find().lean()).toEqual(before);
    expect(before.every((t) => !t.isPublic)).toBe(true);
  });
});

describe("delete-guest-users", () => {
  const left = async () => (await UserModel.find().distinct("_id")).map(String).sort();
  const everyone = ["guest_invited", "guest_plain", "guest_room", "real"];
  const typed = (name: string) => vi.fn(async () => name);

  beforeEach(async () => {
    await UserModel.create([
      { _id: "real", email: "real@example.com", firstName: "Asha" },
      { _id: "guest_plain", firstName: "A", isGuest: true },
      { _id: "guest_room", firstName: "B", isGuest: true, isRoomGuest: true },
      // A one-tap guest who later joined someone's trip.
      { _id: "guest_invited", firstName: "C", isGuest: true },
    ] as any);
    await trip({
      destination: "Goa",
      collaborators: [{ userId: "guest_invited", role: "viewer", joinedVia: "invite" }],
    });
    await trip({ destination: "Manali", userId: "guest_plain" });
  });

  it("deletes nothing, and doesn't ask, without --apply", async () => {
    const ask = typed(mongoose.connection.name);
    await deleteGuests([], ask);
    expect(ask).not.toHaveBeenCalled();
    expect(await left()).toEqual(everyone);
  });

  it.each(["", "tripmate", "TEST", "y"])("deletes nothing when %j is typed", async (name) => {
    await expect(deleteGuests(["--apply"], typed(name))).rejects.toThrow("Nothing deleted");
    expect(await left()).toEqual(everyone);
    expect(await TripModel.countDocuments()).toBe(2);
  });

  it("keeps room guests when the right name is typed", async () => {
    await deleteGuests(["--apply"], typed(` ${mongoose.connection.name} `));
    expect(await left()).toEqual(["guest_invited", "guest_room", "real"]);
    expect(await TripModel.find().distinct("destination")).toEqual(["Goa"]);
  });

  it("deletes room guests only when told to", async () => {
    await deleteGuests(["--apply", "--include-room-guests"], typed(mongoose.connection.name));
    expect(await left()).toEqual(["real"]);
  });
});
