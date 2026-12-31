/** @vitest-environment node */
/** Prices lost from drafted plans, and stops matched to places far away. No paid call is made. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { AiUtilitiesService } from "../../server/AiUtilitiesService";
import { DraftingAgent } from "../../server/services/agents/DraftingAgent";
import { applyCosts, type CostInputs } from "@shared/tripCost";
import {
  DAY_TRIP_KM,
  inReach,
  isStandIn,
  kmBetween,
  placeTogether,
  sameName,
  taxiMinutes,
} from "@shared/realPlaces";
import { tripMoney } from "@shared/tripMoney";

const HOME = { lat: 4.6, lon: -61.1 }; // Santa Elena de Uairén
const CARACAS = { lat: 10.49, lon: -66.88 };
const near = (i: number) => ({ lat: HOME.lat + i / 20, lon: HOME.lon });
const hit = (name: string, p: { lat: number; lon: number }) => ({
  name,
  types: [],
  geometry: { location: { lat: p.lat, lng: p.lon } },
});
const eat = (title: string, cost?: number) => ({
  time: "01:00 PM",
  title,
  address: "Santa Elena",
  type: "restaurant",
  cost,
});
const see = (title: string, entryFee?: number) => ({
  time: "09:00 AM",
  title,
  address: "Gran Sabana",
  type: "park",
  entryFee,
});

/** What the map search answers for each name. */
let map: Record<string, any[]>;
let restaurants: { name: string; address: string }[];
let draft: any[][];
const plan = async (more = {}) =>
  (await new AiUtilitiesService().planTrip({
    destination: "Gran Sabana, Venezuela",
    days: draft.length,
    persons: 2,
    currency: "INR",
    typeOfTrip: "adventure",
    travelMedium: "road",
    fresh: true,
    ...more,
  })) as any;

beforeEach(() => {
  map = {};
  restaurants = [];
  const proto = AiUtilitiesService.prototype as any;
  proto.constructor.cache.clear();
  server.use(
    http.get("https://nominatim.openstreetmap.org/search", ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.get("q")!.startsWith("Vadodara")
          ? [{ lat: "22.3072", lon: "73.1812", display_name: "Vadodara, Gujarat, India" }]
          : [
              {
                lat: String(HOME.lat),
                lon: String(HOME.lon),
                display_name: "Gran Sabana, Bolívar, Venezuela",
                boundingbox: ["4.1", "6.1", "-62.6", "-60.6"],
              },
            ],
      ),
    ),
    http.get("https://photon.komoot.io/api/", () => HttpResponse.json({ features: [] })),
  );
  vi.spyOn(proto, "searchPlaces").mockImplementation(async (q: any) => map[q.split(",")[0]] ?? []);
  vi.spyOn(proto, "getPointsOfInterest").mockResolvedValue([]);
  vi.spyOn(proto, "getRealPlacesFromGemini").mockImplementation(async (_d, type) =>
    type === "restaurants" ? restaurants : [],
  );
  vi.spyOn(proto, "generateWithGemini").mockImplementation(async () =>
    JSON.stringify({
      itinerary: draft.map((activities, i) => ({ day: i + 1, activities })),
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

describe("prices", () => {
  it("keeps a named restaurant and its price, and a sight's ticket, abroad", async () => {
    restaurants = [{ name: "Tumá Serö", address: "Santa Elena" }];
    draft = [
      [
        see("Salto Kamá", 300),
        eat("Restaurant Nova Opção", 650),
        eat("Alfredo's Cafe"),
        eat("Lunch at a local restaurant", 400),
        see("Quebrada de Jaspe"),
        see("Laguna Yuruaní", 0),
      ],
    ];
    const [day] = (await plan()).itinerary;
    const stop = (name: string) => day.activities.find((a: any) => a.title === name);
    expect(stop("Restaurant Nova Opção").cost).toBe(650);
    expect(stop("Salto Kamá").entryFee).toBe(300);
    // Nobody gave these a price, so they have none: 0 would say they're free.
    expect(stop("Alfredo's Cafe")).not.toHaveProperty("cost");
    expect(stop("Quebrada de Jaspe")).not.toHaveProperty("entryFee");
    expect(stop("Laguna Yuruaní").entryFee).toBe(0);
    // Only the stand-in was replaced, and the old price didn't come along.
    expect(stop("Tumá Serö")).not.toHaveProperty("cost");
    expect(day.activities).toHaveLength(6);
  }, 20000);

  it("still totals a trip in India, and one abroad from the prices it has", async () => {
    draft = [
      [see("Laxmi Vilas Palace", 50), eat("Mandap Restaurant", 100), eat("Kalyan Cafe")],
      [see("Sayaji Baug", 0), see("Baroda Museum")],
    ];
    const india = await plan({ destination: "Vadodara", budget: 20000 });
    expect(india.planner).toBe("main");
    expect(india.costBreakdown.food).toBeGreaterThan(0);
    expect(india.totalEstimatedCost).toBe(india.costBreakdown.total);
    expect(india.costBreakdown.activities).toBe(100); // two tickets at 50
    const saved = { ...india, groupSize: 2, budget: 20000 };
    expect(tripMoney(saved).total).toBeGreaterThanOrEqual(india.costBreakdown.total);

    draft = [[see("Salto Kamá", 300), eat("Nova Opção", 650), eat("Alfredo's")]];
    const abroad = await plan();
    const money = tripMoney({ ...abroad, groupSize: 2, budget: 50000 });
    expect(money.total).toBe(2 * (300 + 650));
    expect(money.someMeals || money.missing.length === 0).toBe(true);
  }, 20000);

  it("doesn't fill a missing meal price in from the city's average", () => {
    const c: CostInputs = {
      destination: "Vadodara",
      days: 1,
      people: 1,
      budget: 20000,
      currency: "INR",
      fx: 1,
      fares: null,
    };
    const p: any = applyCosts(
      { itinerary: [{ activities: [eat("Mandap"), eat("Kutir", 90)] }] },
      c,
    );
    expect(p.itinerary[0].activities.map((a: any) => a.cost)).toEqual([undefined, 90]);
    expect(p.costBreakdown.food).toBeGreaterThan(0);
  });

  it("knows a stand-in from a real name with the same words in it", () => {
    for (const n of [
      "Dinner",
      "Lunch at a local restaurant",
      "Dinner at Restaurant",
      "Popular restaurant in Vadodara",
      "Top Rated Cafe",
      "Tourist attraction",
    ])
      expect(isStandIn(n, "Vadodara, India"), n).toBe(true);
    for (const n of [
      "Under The Wood Restaurant",
      "Cafe Coffee Day",
      "Lunch at Britto's",
      "The Breakfast Club",
      "Landmark Mall",
      "Vadodara Cafe",
    ])
      expect(isStandIn(n, "Vadodara, India"), n).toBe(false);
  });
});

describe("places far away", () => {
  it("takes a nearer place of the same name, and leaves out one that's only far away", async () => {
    map = {
      "Salto Kamá": [hit("Salto Kamá", near(1))],
      "Posada Los Pinos": [hit("Posada Los Pinos", CARACAS), hit("Los Pinos", near(2))],
      "El Fogón Caraqueño": [hit("El Fogón Caraqueño", CARACAS)],
      "Mirador Kavanayén": [hit("Caracas", CARACAS), hit("Something else", near(3))],
    };
    draft = [
      [
        see("Salto Kamá"),
        eat("Posada Los Pinos"),
        eat("El Fogón Caraqueño"),
        see("Mirador Kavanayén"),
      ],
    ];
    const got = await plan();
    const stops = got.itinerary[0].activities;
    expect(stops.map((a: any) => a.title)).toEqual([
      "Salto Kamá",
      "Posada Los Pinos",
      "Mirador Kavanayén",
    ]);
    expect(stops[1]).toMatchObject(near(2));
    // The search found something else, so we don't know where this one is.
    expect(stops[2].lat).toBeUndefined();
    expect(got.fewPlaces).toBe(true);
    for (const a of stops)
      expect(a.routeFromPrevious?.distance_km ?? 0).toBeLessThanOrEqual(DAY_TRIP_KM);
  }, 20000);

  it("a flight doesn't cost the next stop its place in the plan", async () => {
    const CANAIMA = { lat: 6.24, lon: -62.85 }; // 265 km from Santa Elena
    map = {
      "Salto Kamá": [hit("Salto Kamá", near(1))],
      "Salto El Sapo": [hit("Salto El Sapo", CANAIMA)],
      "Museo de Arte": [hit("Museo de Arte", CARACAS)],
      "Flight to Canaima": [hit("Flight to Canaima", CARACAS)],
    };
    for (const type of ["travel", "flight", "sightseeing"]) {
      const flight = { ...see("Flight to Canaima", 9000), type };
      draft = [
        [see("Salto Kamá"), flight, see("Salto El Sapo")],
        [flight, see("Museo de Arte")],
      ];
      const got = await plan();
      expect(got.planner, type).toBe("main");
      const [one, two] = got.itinerary.map((d: any) => d.activities);
      expect(one.map((a: any) => a.title)).toEqual([
        "Salto Kamá",
        "Flight to Canaima",
        "Salto El Sapo",
      ]);
      expect(one[1].type).toBe("travel");
      expect(one[1].lat).toBeUndefined();
      expect(one[2]).toMatchObject(CANAIMA);
      // Nobody takes a taxi across a flight, and its fare isn't an entry ticket.
      expect(one[2].routeFromPrevious).toBeUndefined();
      expect(one[1]).not.toHaveProperty("entryFee");
      // Outside the trip's own area: it stays, without a pin we can't vouch for.
      expect(two[1].title).toBe("Museo de Arte");
      expect(two[1].lat).toBeUndefined();
      expect(got.fewPlaces).toBeUndefined();
    }
  }, 30000);

  it("keeps the draft when a day's only stop is far away", async () => {
    map = { "El Fogón": [hit("El Fogón", CARACAS)] };
    draft = [[see("Salto Kamá")], [eat("El Fogón")]];
    const got = await plan();
    expect(got.planner).toBe("main");
    expect(got.itinerary[1].activities[0].lat).toBeUndefined();
  }, 20000);

  it("keeps the draft when it lists a hotel, night after night", async () => {
    const stay = { ...see("Posada Los Pinos", 4000), type: "accommodation" };
    draft = [
      [see("Laxmi Vilas Palace", 50), stay],
      [see("Sayaji Baug"), stay],
    ];
    const got = await plan({ destination: "Vadodara", budget: 20000 });
    expect(got.planner).toBe("main");
    for (const day of got.itinerary) {
      expect(day.activities[1]).toMatchObject({ title: "Posada Los Pinos", type: "hotel" });
      // Rooms are already in the estimate.
      expect(day.activities[1]).not.toHaveProperty("entryFee");
    }
    expect(got.costBreakdown.activities).toBe(100);
  }, 20000);

  it("counts only the road past 30 km at 50 km/h, so further never reads as quicker", () => {
    expect(taxiMinutes(10)).toBe(35);
    expect(taxiMinutes(30)).toBe(75);
    expect(taxiMinutes(31)).toBe(76);
    expect(taxiMinutes(80)).toBe(135);
    expect(taxiMinutes(200)).toBe(279);
    for (let km = 1; km <= 200; km++) expect(taxiMinutes(km)).toBeGreaterThan(taxiMinutes(km - 1));
  });

  it("gives an added stop no pin rather than a far one", async () => {
    map = { "El Fogón": [hit("El Fogón", CARACAS)], "Salto Kamá": [hit("Salto Kamá", near(1))] };
    const s: any = new AiUtilitiesService();
    expect(await s.resolveCoordinates("El Fogón", "Gran Sabana, Venezuela")).toBeNull();
    expect(await s.resolveCoordinates("Salto Kamá", "Gran Sabana, Venezuela")).toEqual(near(1));
  });

  it("allows real day trips, and a whole state or country", () => {
    const delhi = { lat: 28.6139, lon: 77.209 };
    const agra = { lat: 27.1767, lon: 78.0081 };
    expect(kmBetween(delhi, agra)).toBeLessThan(DAY_TRIP_KM);
    expect(inReach(agra, delhi)).toBe(true);
    expect(inReach(CARACAS, HOME)).toBe(false);
    expect(inReach(CARACAS, { ...HOME, radiusKm: 900 })).toBe(true);
    expect(inReach(CARACAS, null)).toBe(true);
  });

  it("keeps a day together even when we don't know where the destination is", () => {
    expect(placeTogether([[near(1)], [CARACAS], [near(2)]])).toEqual([near(1), undefined, near(2)]);
    expect(placeTogether([[near(1)], [CARACAS, near(3)], [near(2)]])[1]).toEqual(near(3));
    expect(placeTogether([[near(1)], [CARACAS]], HOME)).toEqual([near(1), undefined]);
    expect(placeTogether([[], [near(1)]])).toEqual([undefined, near(1)]);
  });

  it("matches names whatever the accents, but not on the destination alone", () => {
    expect(sameName("Restaurant Nova Opção", "Nova Opcao", "Gran Sabana")).toBe(true);
    expect(sameName("Gran Sabana Lodge", "Gran Sabana", "Gran Sabana, Venezuela")).toBe(false);
  });
});

it("tells the drafter about long treks, far places and unknown prices", async () => {
  const ask = vi.fn(async (_: string) => "{}");
  await new DraftingAgent({ openai: null, geminiHelper: ask }).generateDraft(
    "x",
    {},
    { destination: "Gran Sabana", days: 3 },
  );
  const prompt = ask.mock.calls[0][0];
  expect(prompt).toContain("NEVER put a trek, climb or expedition that takes more than one day");
  expect(prompt).toContain("within a day trip of Gran Sabana");
  expect(prompt).toContain("Leave a price out if you don't know it");
});
