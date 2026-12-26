/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { TripModel } from "@shared/schema";
import { connectDB, closeDB } from "../helpers/db";
import { createTrip } from "../helpers/factories";
import { server } from "../mocks/server";
import { mayBeGoogles, replaceOldStopCoords } from "../../server/services/stopCoords";

const DAY = 24 * 60 * 60 * 1000;
let asked: string[];
const osm = (places: Record<string, { lat: string; lon: string }>, status = 200) =>
  server.use(
    http.get("https://nominatim.openstreetmap.org/search", ({ request }) => {
      const q = new URL(request.url).searchParams.get("q")!;
      asked.push(q);
      const hit = places[q.split(",")[0]];
      return HttpResponse.json(hit ? [{ ...hit, display_name: "India" }] : [], { status });
    }),
    http.get("https://photon.komoot.io/api/", () =>
      HttpResponse.json({ features: [] }, { status }),
    ),
  );
const add = async (activities: any[], age: number) => {
  const trip = await TripModel.create({
    ...createTrip("u-coords"),
    destination: "Qqhampi",
    itinerary: [{ dayIndex: 0, activities }],
  });
  const at = new Date(Date.now() - age * DAY);
  await TripModel.collection.updateOne(
    { _id: trip._id },
    { $set: { createdAt: at, updatedAt: at } },
  );
  return { id: trip._id, at };
};
const stops = async (id: unknown) =>
  (await TripModel.findById(id).lean())!.itinerary![0].activities as any[];

describe("stop coordinates older than Google's terms allow", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(async () => {
    asked = [];
    await TripModel.deleteMany({});
  });

  it("tells what may be Google's from the AI's estimates and OpenStreetMap's", () => {
    expect(mayBeGoogles({ lat: 15.3350131, lon: 76.4600212 })).toEqual({
      lat: 15.3350131,
      lon: 76.4600212,
    });
    expect(mayBeGoogles({ latitude: 15.3350131, longitude: 76.46 })).not.toBeNull();
    expect(mayBeGoogles({ lat: 15.335, lon: 76.4601 })).toBeNull();
    expect(mayBeGoogles({ title: "No pin" })).toBeNull();
    const osmPin = "15.3350131,76.4600212";
    expect(mayBeGoogles({ lat: 15.3350131, lon: 76.4600212, osmPin })).toBeNull();
    expect(mayBeGoogles({ lat: 15.3350132, lon: 76.4600212, osmPin })).not.toBeNull(); // picked again
  });

  it("replaces them once, and removes those OpenStreetMap doesn't have nearby", async () => {
    osm({ Temple: { lat: "15.3361111", lon: "76.4611111" }, Cafe: { lat: "28.61", lon: "77.2" } });
    const old = await add(
      [
        {
          id: "a",
          title: "Visit",
          placeName: "Temple",
          lat: 15.3350131,
          lon: 76.4600212,
          notes: "x",
        },
        { id: "b", title: "Cafe", lat: 15.3350131, lon: 76.4600212 },
        { id: "c", title: "Gone", latitude: 15.3350131, longitude: 76.4600212 },
        { id: "d", title: "Estimate", lat: 15.33, lon: 76.46 },
      ],
      26,
    );
    const recent = await add([{ id: "e", title: "Temple", lat: 15.3350131, lon: 76.4600212 }], 24);

    expect(await replaceOldStopCoords()).toEqual({ replaced: 1, removed: 2 });
    const osmPin = "15.3361111,76.4611111";
    expect(await stops(old.id)).toEqual([
      {
        id: "a",
        title: "Visit",
        placeName: "Temple",
        lat: 15.3361111,
        lon: 76.4611111,
        notes: "x",
        osmPin,
      },
      { id: "b", title: "Cafe" },
      { id: "c", title: "Gone" },
      { id: "d", title: "Estimate", lat: 15.33, lon: 76.46 },
    ]);
    expect((await TripModel.findById(old.id))!.updatedAt).toEqual(old.at);
    expect((await stops(recent.id))[0].lat).toBe(15.3350131);

    asked = [];
    expect(await replaceOldStopCoords()).toEqual({ replaced: 0, removed: 0 });
    expect(asked).toEqual([]);
  });

  it("removes nothing while the lookups are down", async () => {
    osm({}, 503);
    const { id } = await add([{ id: "a", title: "Temple", lat: 15.3350131, lon: 76.4600212 }], 60);
    expect(await replaceOldStopCoords()).toEqual({ replaced: 0, removed: 0 });
    expect((await stops(id))[0].lat).toBe(15.3350131);
  });
});
