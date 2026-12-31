/** @vitest-environment node */
/** "A friend updated the trip" is only for changes a friend made. */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import { http, HttpResponse } from "msw";
import { app } from "../../server/index";
import { packingListToolHandler } from "../../server/agent/tools/handlers/packingListToolHandler";
import { socketService } from "../../server/services/SocketService";
import * as photos from "../../server/services/tripPhoto";
import { server } from "../mocks/server";
import { connectDB, closeDB } from "../helpers/db";
import { createTrip, createUser } from "../helpers/factories";
import { TripModel } from "@shared/schema";

let sent: any;
const signUp = async () => {
  const res = await request(app).post("/api/v1/auth/signup").send(createUser());
  const id = String(res.body.user.id ?? res.body.user._id);
  const trip = await TripModel.create(createTrip(id, { destination: "Gran Sabana" }));
  return { id, trip: String(trip._id), auth: { Authorization: `Bearer ${res.body.token}` } };
};
beforeAll(async () => await connectDB());
afterAll(async () => await closeDB());
beforeEach(() => {
  vi.restoreAllMocks();
  sent = vi.spyOn(socketService, "broadcastMutation").mockImplementation(() => {});
  vi.spyOn(photos, "findPhoto").mockResolvedValue({ imageUrl: "https://x.test/a.jpg" } as any);
  server.use(
    http.get("https://nominatim.openstreetmap.org/search", () => HttpResponse.json([])),
    http.get("https://photon.komoot.io/api/", () => HttpResponse.json({ features: [] })),
  );
});

/** The page credits "a friend" when a change isn't silent, a refresh, or their own. */
const credited = (userId: string) =>
  sent.mock.calls.filter(
    ([, m, skip]: any) =>
      !m.silent && m.type !== "trip-refreshed" && skip !== userId && m.actorId !== userId,
  );

it("a photo found in the background isn't put down to a friend", async () => {
  const { id, trip, auth } = await signUp();
  await request(app).post(`/api/v1/trips/${trip}/image`).set(auth).expect(200);
  expect(sent).toHaveBeenCalledWith(
    trip,
    expect.objectContaining({ type: "trip-updated", silent: true }),
  );
  expect(credited(id)).toEqual([]);
});

it("nor is what Atlas packs for you, while others do hear about it", async () => {
  const { id, trip } = await signUp();
  for (const action of ["add_item", "toggle_packed", "remove_item"] as const)
    await packingListToolHandler({ tripId: trip, action, itemName: "Torch" }, id);
  expect(sent).toHaveBeenCalledTimes(3);
  expect(credited(id)).toEqual([]);
  expect(credited("someone-else")).toHaveLength(3);
});
