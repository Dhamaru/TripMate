/** @vitest-environment node */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

vi.mock("../../server/config", async (orig) => {
  const mod: any = await orig();
  return { ...mod, config: { ...mod.config, GOOGLE_API_KEY: "test-key" } };
});

import request from "supertest";
import { http, HttpResponse } from "msw";
import { TripModel } from "@shared/schema";
import { app } from "../../server/index";
import { server } from "../mocks/server";
import { connectDB, closeDB } from "../helpers/db";
import { createUser, createTrip } from "../helpers/factories";
import {
  findPhoto,
  googlePhoto,
  placePhotoUrl,
  wikipediaPhoto,
} from "../../server/services/tripPhoto";
import { dropStoredGoogleContent } from "../../server/migrations";
import { bump, takeGoogleQuota, UsageCounterModel } from "../../server/services/billedQuota";
import { config } from "../../server/config";

const meta = (over: any = {}) => ({
  Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Asha">Asha &amp; Co</a>' },
  LicenseShortName: { value: "CC BY-SA 4.0" },
  LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" },
  ...over,
});
/** Wikipedia's article picture, as Commons describes it. */
const wiki = (info: any = {}, ext: any = {}) =>
  server.use(
    http.get("https://en.wikipedia.org/w/api.php", () =>
      HttpResponse.json({ query: { pages: { 1: { title: "Hampi", pageimage: "Hampi.jpg" } } } }),
    ),
    http.get("https://commons.wikimedia.org/w/api.php", () =>
      HttpResponse.json({
        query: {
          pages: {
            1: {
              imageinfo: [
                {
                  mime: "image/jpeg",
                  width: 4000,
                  height: 2600,
                  thumburl: "https://upload.wikimedia.org/thumb/1280px-Hampi.jpg",
                  descriptionurl: "https://commons.wikimedia.org/wiki/File:Hampi.jpg",
                  extmetadata: meta(ext),
                  ...info,
                },
              ],
            },
          },
        },
      }),
    ),
  );

const PLACE = "ChIJgoodplace01";
let calls: string[];
const google = () =>
  server.use(
    http.get("https://maps.googleapis.com/maps/api/place/:kind/json", ({ params, request: r }) => {
      calls.push(String(params.kind));
      if (params.kind === "details")
        return HttpResponse.json({
          result: {
            photos: [
              { photo_reference: "tall", width: 1200, height: 3000 },
              {
                photo_reference: "wide",
                width: 3000,
                height: 1800,
                html_attributions: ['<a href="https://maps.google.com/maps/contrib/1">Ravi K</a>'],
              },
            ],
          },
        });
      expect(r.url).toContain("test-key");
      return HttpResponse.json({
        results: [
          { name: "Tall one", place_id: "ChIJtallplace1", photos: [{ width: 900, height: 1600 }] },
          { name: "Good one", place_id: PLACE, photos: [{ width: 3000, height: 1800 }] },
        ],
      });
    }),
    http.get("https://maps.googleapis.com/maps/api/place/photo", ({ request: r }) => {
      calls.push(`photo:${new URL(r.url).searchParams.get("photo_reference")}`);
      return new HttpResponse(Buffer.from("jpeg"), { headers: { "Content-Type": "image/jpeg" } });
    }),
  );

describe("Trip photos", () => {
  beforeAll(async () => await connectDB());
  afterAll(async () => await closeDB());
  beforeEach(() => {
    calls = [];
  });

  it("takes Wikipedia's picture with its author, licence and page", async () => {
    wiki();
    expect(await wikipediaPhoto("Hampi, India")).toEqual({
      imageUrl: "https://upload.wikimedia.org/thumb/1280px-Hampi.jpg",
      imageCaption: "Hampi",
      imageCredit: {
        author: "Asha & Co",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Hampi.jpg",
      },
    });
  });

  it.each([
    ["portrait", { width: 2600, height: 4000 }, {}],
    ["too small", { width: 1100, height: 700 }, {}],
    ["a map or logo", { mime: "image/svg+xml" }, {}],
    ["without an author", {}, { Artist: undefined }],
    ["without a licence", {}, { LicenseShortName: undefined }],
    [
      "of a cremation, by its file name",
      { descriptionurl: "https://commons.wikimedia.org/wiki/File:Ghats,_Cremation_ceremony.jpg" },
      {},
    ],
    [
      "of a funeral, by its description",
      {},
      { ImageDescription: { value: "A <b>funeral</b> procession" } },
    ],
    ["of a cremation, by its categories", {}, { Categories: { value: "Ghats|Hindu cremation" } }],
  ])("skips a picture that is %s", async (_why, info, ext) => {
    wiki(info, ext);
    expect(await wikipediaPhoto("Hampi")).toBeNull();
  });

  it("keeps only Google's place ID, and only for a place with a landscape photo", async () => {
    google();
    const photo = await googlePhoto("Qqzz Valley");
    expect(photo).toEqual({ imageUrl: placePhotoUrl(PLACE) });
    // The ID is remembered, so asking again costs nothing.
    expect(await googlePhoto("qqzz valley ")).toEqual(photo);
    expect(calls).toEqual(["textsearch"]);
  });

  it("passes over cremation grounds, whatever Google ranks first", async () => {
    server.use(
      http.get("https://maps.googleapis.com/maps/api/place/textsearch/json", () =>
        HttpResponse.json({
          results: ["Manikarnika Ghat", "Harishchandra Ghat", "City Crematorium", "Assi Ghat"].map(
            (name, i) => ({
              name,
              place_id: `ChIJghat00000${i}`,
              photos: [{ width: 3000, height: 1800 }],
            }),
          ),
        }),
      ),
    );
    expect((await googlePhoto("Qqghat"))?.imageUrl).toBe(placePhotoUrl("ChIJghat000003"));
  });

  it("doesn't take a refused search for a place without photos", async () => {
    server.use(
      http.get("https://maps.googleapis.com/maps/api/place/textsearch/json", () =>
        HttpResponse.json({ status: "OVER_QUERY_LIMIT", results: [] }),
      ),
    );
    expect(await googlePhoto("Qqrefused")).toBeNull();
    google();
    expect((await googlePhoto("Qqrefused"))?.imageUrl).toBe(placePhotoUrl(PLACE));
  });

  it("asks Google first, and Wikipedia once photos reach their daily limit", async () => {
    google();
    await UsageCounterModel.deleteMany({});
    const s = await request(app).post("/api/v1/auth/signup").send(createUser());
    const add = (destination: string) =>
      TripModel.create({ ...createTrip(s.body.user.id), destination });
    const look = async (id: string) =>
      (
        await request(app)
          .post(`/api/v1/trips/${id}/image`)
          .set({ Authorization: `Bearer ${s.body.token}` })
      ).body;

    wiki();
    expect((await look((await add("Qqfirst")).id)).imageUrl).toBe(placePhotoUrl(PLACE));
    expect(calls).toEqual(["textsearch"]);

    // Planning goes on; only photos stop.
    await bump("google:photos", config.GOOGLE_DAILY_PHOTO_MAX);
    expect((await look((await add("Qqlater")).id)).imageCredit.author).toBe("Asha & Co");
    expect(calls).toEqual(["textsearch"]);
    expect(await takeGoogleQuota({ _id: "planner" })).toBe(true);
    await UsageCounterModel.deleteMany({});
    await TripModel.deleteMany({ userId: s.body.user.id });
  });

  it("serves a place's photo with its credit, for a trip's place only, and keeps no copy", async () => {
    google();
    await UsageCounterModel.deleteMany({});
    const url = placePhotoUrl(PLACE);
    expect((await request(app).get(url)).status).toBe(404); // on no trip
    expect(calls).toEqual([]);

    await TripModel.create({ ...createTrip("u-photo"), destination: "Qqzz", imageUrl: url });
    const view = await request(app).get(url);
    expect(view.headers["cache-control"]).toBe("no-store");
    expect(view.body).toMatchObject({
      author: "Ravi K",
      sourceUrl: "https://maps.google.com/maps/contrib/1",
      src: `data:image/jpeg;base64,${Buffer.from("jpeg").toString("base64")}`,
    });
    expect(calls).toEqual(["details", "photo:wide"]);
    await request(app).get(url);
    expect(calls).toHaveLength(4);
  });

  describe("a country, whose article leads with its flag", () => {
    const ANGEL = { lat: 5.97, lon: -62.54 };
    const page = (title: string, pageimage: string, length: number, at?: any) => ({
      title,
      pageimage,
      length,
      ...(at ? { coordinates: [at] } : {}),
    });
    /** Commons: size and author by file name. Anything else is a good photo. */
    const files: Record<string, any> = {
      "Tall.jpg": { width: 2000, height: 3000 },
      "Small.jpg": { width: 800, height: 500 },
      "Nobody.jpg": { extmetadata: meta({ Artist: undefined }) },
    };
    let articles: any[];
    let category: Record<string, any[]>;
    let asked: string[];
    beforeEach(async () => {
      [articles, category, asked] = [[], {}, []];
      await UsageCounterModel.deleteMany({});
      await bump("google:photos", config.GOOGLE_DAILY_PHOTO_MAX); // Google's done for today
      const list = (pages: any[]) => HttpResponse.json({ query: { pages: { ...pages } } });
      server.use(
        http.get("https://en.wikipedia.org/w/api.php", ({ request: r }) => {
          const q = new URL(r.url).searchParams;
          asked.push(q.get("gcmtitle") ?? q.get("titles") ?? "search");
          if (q.get("gcmtitle")) return list(category[q.get("gcmtitle")!] ?? []);
          if (q.get("prop") === "pageimages")
            return list([page("Qqland", "Flag_of_Qqland.svg", 9)]);
          return list(articles);
        }),
        http.get("https://commons.wikimedia.org/w/api.php", ({ request: r }) => {
          const name = new URL(r.url).searchParams.get("titles")!.replace("File:", "");
          asked.push(name);
          return list([
            {
              imageinfo: [
                {
                  mime: name.endsWith(".svg") ? "image/svg+xml" : "image/jpeg",
                  width: 4000,
                  height: 2600,
                  thumburl: `https://upload.wikimedia.org/thumb/1280px-${name}`,
                  descriptionurl: `https://commons.wikimedia.org/wiki/File:${name}`,
                  extmetadata: meta(),
                  ...files[name],
                },
              ],
            },
          ]);
        }),
        http.get("https://nominatim.openstreetmap.org/search", () =>
          HttpResponse.json([
            {
              lat: "8",
              lon: "-66",
              display_name: "Qqland",
              boundingbox: ["0.6", "12.2", "-73.3", "-59.8"],
            },
          ]),
        ),
      );
    });
    afterAll(async () => void (await UsageCounterModel.deleteMany({})));

    it("shows the best-known sight on the plan that has a usable photo", async () => {
      articles = [
        page("Small Hill", "Small.jpg", 900, ANGEL),
        page("Tall Tower", "Tall.jpg", 800, ANGEL),
        page("Uncredited Lake", "Nobody.jpg", 700, ANGEL),
        page("Angel Falls", "Angel.jpg", 600, ANGEL),
        page("Little Falls", "Little.jpg", 10, ANGEL),
        // Same name, other side of the world; and a page that isn't a place.
        page("Victoria Falls", "Far.jpg", 9000, { lat: -17.9, lon: 25.8 }),
        page("Falls", "Band.jpg", 9999),
      ];
      const stops = [
        { title: "Angel Falls", type: "sightseeing" },
        { title: "Lunch", type: "restaurant" },
        { title: "Hotel Qq", type: "hotel" },
        { title: "City Museum", type: "museum" },
      ];
      const photo = await findPhoto("Qqland", undefined, { stops });
      expect(photo).toMatchObject({
        imageUrl: "https://upload.wikimedia.org/thumb/1280px-Angel.jpg",
        imageCaption: "Angel Falls",
        imageCredit: { author: "Asha & Co", license: "CC BY-SA 4.0" },
      });
      // Only the sight is looked up, and Google, past its limit, isn't asked.
      expect(asked).toContain("Angel Falls");
      expect(asked.some((q) => /Far|Band/.test(q))).toBe(false);
      expect(calls).toEqual([]);
    });

    it("goes on to the country's own landmarks when the plan has none", async () => {
      category = {
        "Category:World Heritage Sites in Qqland": [page("Tall Tower", "Tall.jpg", 5, ANGEL)],
        "Category:National parks of the Qqland": [page("Qq Park", "Park.jpg", 5, ANGEL)],
      };
      expect((await findPhoto("Qqland"))?.imageCaption).toBe("Qq Park");
      category = {};
      expect(await findPhoto("Qqland")).toBeNull();
    });

    it("tries a trip without a photo once a day, until its place changes", async () => {
      const s = await request(app).post("/api/v1/auth/signup").send(createUser());
      const auth = { Authorization: `Bearer ${s.body.token}` };
      const trip = await TripModel.create({
        ...createTrip(s.body.user.id),
        destination: "Qqland",
        itinerary: [{ dayIndex: 0, activities: [{ id: "a", title: "Angel Falls", type: "park" }] }],
      });
      const open = async () =>
        (await request(app).post(`/api/v1/trips/${trip.id}/image`).set(auth)).body.imageUrl;
      expect(await open()).toBeUndefined();
      articles = [page("Angel Falls", "Angel.jpg", 600, ANGEL)];
      asked = [];
      expect(await open()).toBeUndefined();
      expect(asked).toEqual([]);

      const yesterday = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await TripModel.updateOne({ _id: trip.id }, { photoTriedAt: yesterday });
      expect(await open()).toContain("Angel.jpg");
      const before = Date.now();
      await request(app).put(`/api/v1/trips/${trip.id}`).set(auth).send({ destination: "Qqtown" });
      await vi.waitFor(async () =>
        expect((await TripModel.findById(trip.id))?.photoTriedAt?.getTime()).toBeGreaterThanOrEqual(
          before,
        ),
      );
      await TripModel.deleteMany({ userId: s.body.user.id });
    });

    it("shows a landmark when a saved Google photo can't be loaded", async () => {
      category = {
        "Category:World Heritage Sites in Qqland": [page("Qq Fort", "Fort.jpg", 5, ANGEL)],
      };
      const url = placePhotoUrl("ChIJqqlandplace");
      await TripModel.create({ ...createTrip("u-qq"), destination: "Qqland", imageUrl: url });
      expect((await request(app).get(url)).body.src).toContain("Fort.jpg");
      await TripModel.deleteMany({ userId: "u-qq" });
    });
  });

  it("shows signed-out visitors Wikipedia's photo past the limit, and never pays for half a view", async () => {
    google();
    wiki();
    await UsageCounterModel.deleteMany({});
    await TripModel.create({ ...createTrip("u-cap"), imageUrl: placePhotoUrl("ChIJcapplace01") });
    await bump("google:photos", config.GOOGLE_DAILY_PHOTO_MAX - 3);
    const view = async () => (await request(app).get(placePhotoUrl("ChIJcapplace01"))).body;
    expect((await view()).author).toBe("Ravi K");
    for (let i = 0; i < 2; i++)
      expect(await view()).toEqual({
        author: "Asha & Co",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Hampi.jpg",
        src: "https://upload.wikimedia.org/thumb/1280px-Hampi.jpg",
      });
    expect(calls).toEqual(["details", "photo:wide"]);
    await UsageCounterModel.deleteMany({});
  });

  it("clears Google's names and photo references from saved trips, once", async () => {
    const credit = { author: "A", license: "CC0", sourceUrl: "https://commons.wikimedia.org/x" };
    const add = (imageUrl: string) =>
      TripModel.create({
        ...createTrip("u-clean"),
        imageUrl,
        imageCaption: "Name",
        imageCredit: credit,
      });
    const [byId, byRef, wikiTrip] = [
      await add(placePhotoUrl("ChIJcleanplace1")),
      await add("/api/v1/places/photo?ref=old&w=1200"),
      await add("https://upload.wikimedia.org/x.jpg"),
    ];
    await dropStoredGoogleContent();
    const now = async (t: any) => (await TripModel.findById(t.id).lean())!;
    expect(await now(byId)).toMatchObject({ imageUrl: placePhotoUrl("ChIJcleanplace1") });
    expect((await now(byId)).imageCaption).toBeUndefined();
    expect((await now(byRef)).imageUrl).toBeUndefined();
    expect((await now(byRef)).updatedAt).toEqual(byRef.updatedAt);
    expect(await now(wikiTrip)).toMatchObject({ imageCaption: "Name", imageCredit: credit });
    expect(await dropStoredGoogleContent()).toBe("removed 0 names and 0 photo references");
  });

  it("looks nothing up for a place we have our own photo of", async () => {
    google();
    wiki();
    const s = await request(app).post("/api/v1/auth/signup").send(createUser());
    const auth = { Authorization: `Bearer ${s.body.token}` };
    const trip = await request(app)
      .post("/api/v1/trips")
      .set(auth)
      .send({ ...createTrip(s.body.user.id), destination: "Goa, India" });
    const res = await request(app).post(`/api/v1/trips/${trip.body.id}/image`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.imageUrl).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("finds a new photo when the destination changes, and won't take one from the browser", async () => {
    wiki();
    const s = await request(app).post("/api/v1/auth/signup").send(createUser());
    const auth = { Authorization: `Bearer ${s.body.token}` };
    const trip = await TripModel.create({
      ...createTrip(s.body.user.id),
      destination: "Elsewhere",
      imageUrl: placePhotoUrl("ChIJelsewhere1"),
    });
    const patch = (body: any) => request(app).put(`/api/v1/trips/${trip.id}`).set(auth).send(body);
    await patch({ destination: "Elsewhere", imageUrl: "https://evil.example/x.png" });
    expect((await TripModel.findById(trip.id))!.imageUrl).toBe(placePhotoUrl("ChIJelsewhere1"));
    expect((await patch({ destination: "Hampi" })).status).toBe(200);
    await vi.waitFor(async () =>
      expect((await TripModel.findById(trip.id).lean())?.imageCredit?.author).toBe("Asha & Co"),
    );
  });

  it("no longer looks anything up by photo reference", async () => {
    google();
    expect((await request(app).get("/api/v1/places/photo?ref=anything")).status).toBe(404);
    expect(calls).toEqual([]);
  });
});
