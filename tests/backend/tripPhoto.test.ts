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
import { googlePhoto, placePhotoUrl, wikipediaPhoto } from "../../server/services/tripPhoto";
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
    expect(photo).toEqual({ imageUrl: placePhotoUrl(PLACE), imageCaption: "Good one" });
    expect(JSON.stringify(photo)).not.toMatch(/photo_reference|ref=/);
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
    expect((await googlePhoto("Qqghat"))?.imageCaption).toBe("Assi Ghat");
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

  it("serves a place's photo and credit for a trip's place only, and pays once", async () => {
    google();
    const url = placePhotoUrl(PLACE);
    expect((await request(app).get(url)).status).toBe(404); // on no trip
    expect(calls).toEqual([]);

    await TripModel.create({ ...createTrip("u-photo"), destination: "Qqzz", imageUrl: url });
    // A miss isn't remembered against a place that a trip picks up later.
    const credit = await request(app).get(`${url}&credit=1`);
    expect(credit.body).toMatchObject({
      author: "Ravi K",
      sourceUrl: "https://maps.google.com/maps/contrib/1",
    });
    const image = await request(app).get(url);
    expect(image.headers["content-type"]).toContain("image/jpeg");
    expect(calls).toEqual(["details", "photo:wide"]);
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

  it("won't look up an old photo reference for signed-out callers unless a trip uses it", async () => {
    google();
    const photo = (ref: string) => request(app).get("/api/v1/places/photo").query({ ref });
    const s = await request(app).post("/api/v1/auth/signup").send(createUser());
    await TripModel.create({
      ...createTrip(s.body.user.id),
      imageUrl: "/api/v1/places/photo?ref=saved.ref%2B1&w=1200",
    });
    expect((await photo("anything")).status).toBe(404);
    expect((await photo("saved")).status).toBe(404);
    expect((await photo("savedXref+1")).status).toBe(404);
    expect(calls).toEqual([]);
    expect((await photo("saved.ref+1")).status).toBe(200);
    const mine = await photo("anything").set({ Authorization: `Bearer ${s.body.token}` });
    expect(mine.status).toBe(200);
    expect(calls).toEqual(["photo:saved.ref+1", "photo:anything"]);
  });
});
