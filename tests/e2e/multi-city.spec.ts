/**
 * A trip through several cities, from the planner to the guest's phone.
 *
 * Runs only against a local server with a throwaway database: it signs up, and
 * creates and changes trips. The AI answers and place lookups are stand-ins, so
 * nothing is billed. CI doesn't run it. By hand:
 *   E2E_BASE_URL=http://localhost:5055 npx playwright test multi-city
 */
import { test, expect, type Browser, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL || "http://localhost:5055";
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE);

test.describe.configure({ mode: "serial" });

let page: Page;
let id = "";
let old = "";

const call = (p: Page, method: string, url: string, body?: unknown) =>
  p.evaluate(
    async ([m, u, b]) => {
      const token = document.cookie.match(/XSRF-TOKEN=([^;]*)/)?.[1];
      const r = await fetch(u as string, {
        method: m as string,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "X-CSRF-Token": decodeURIComponent(token) } : {}),
        },
        body: b ? JSON.stringify(b) : undefined,
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [method, url, body] as const,
  );
const saved = async (trip = id) => (await call(page, "GET", `/api/v1/trips/${trip}`)).body;
const cities = (t: any) => t.places?.map((p: any) => `${p.name} ${p.days}`) ?? null;
const days = (t: any) => t.itinerary.map((d: any) => d.activities.map((a: any) => a.title).join());

const stop = (title: string, location?: string) => ({
  ...(location ? { location } : {}),
  activities: [{ title, placeName: title, time: "10:00 AM", type: "sightseeing" }],
});

async function fakes(p: Page) {
  const context = p.context();
  await context.route(/\/api\/v1\/geocode/, (r) => r.fulfill({ json: [] }));
  await context.route(/\/api\/v1\/places\//, (r) => r.fulfill({ json: { items: [] } }));
  await context.route(/\/api\/v1\/weather/, (r) => r.fulfill({ status: 503, json: {} }));
  await context.route(/opentopomap|arcgisonline/, (r) => r.abort());
  await context.route("**/api/v1/trips/generate-itinerary", (r) => {
    const { places } = r.request().postDataJSON();
    const sights = ["Amber Fort", "Hawa Mahal", "Taj Mahal", "Red Fort", "Lodhi Garden"];
    return r.fulfill({
      json: {
        destination: places[0].name,
        planner: "main",
        itinerary: sights.map((s, i) => ({ day: i + 1, dayIndex: i, ...stop(s) })),
      },
    });
  });
  await context.route("**/api/v1/trips/parse-schedule", (r) =>
    r.fulfill({
      json: {
        destination: "Goa",
        days: 3,
        itinerary: [
          { day: 1, ...stop("Baga Beach", "Goa") },
          { day: 2, ...stop("Virupaksha Temple", "Hampi") },
          { day: 3, ...stop("Stone Chariot", "Hampi") },
        ],
      },
    }),
  );
}

async function visitor(browser: Browser) {
  const context = await browser.newContext({ baseURL: BASE, serviceWorkers: "block" });
  const p = await context.newPage();
  await fakes(p);
  return p;
}

async function openCities() {
  await page.goto(`/app/trips/${id}`);
  await page.getByTestId("button-trip-more").click();
  await page.getByTestId("button-trip-cities").click();
  await expect(page.getByTestId("cities-dialog")).toBeVisible();
}
const closed = () => expect(page.getByTestId("cities-dialog")).toBeHidden();

test.beforeAll(async ({ browser }) => {
  test.skip(!LOCAL, "Only on a local server.");
  page = await visitor(browser);
  await page.goto("/signin");
  const signup = await call(page, "POST", "/api/v1/auth/signup", {
    email: `cities${Date.now()}@example.com`,
    password: "Review123!",
    firstName: "Asha",
    lastName: "K",
    over18: true,
    agreed: true,
  });
  expect(signup.status).toBe(201);
  const trip = await call(page, "POST", "/api/v1/trips", {
    destination: "Goa",
    days: 2,
    groupSize: 2,
    currency: "INR",
    itinerary: [stop("Baga Beach"), stop("Fort Aguada")].map((d, i) => ({ dayIndex: i, ...d })),
  });
  old = trip.body.id ?? trip.body._id;
});
test.afterAll(() => page?.context().close());

test("create: three cities, drafted and saved", async () => {
  await page.goto("/app/planner");
  await page.getByTestId("input-destination").fill("Jaipur");
  await page.getByTestId("input-duration").fill("2");
  await page.getByTestId("button-more-cities").click();
  await page.getByTestId("input-city-1").fill("Agra");
  await page.getByTestId("input-city-days-1").fill("1");
  await page.getByTestId("input-city-fare-1").fill("900");
  await page.getByTestId("button-add-city").click();
  await page.getByTestId("input-city-2").fill("Delhi");
  await page.getByTestId("input-city-days-2").fill("2");
  await page.getByTestId("input-group-size").fill("2");
  await page.getByTestId("button-create-trip").click();
  await page.getByTestId("button-save-trip").click();
  await page.waitForURL(/trips\/[a-f0-9]{24}/);
  id = page.url().match(/[a-f0-9]{24}/)![0];
  await expect(page.getByTestId("trip-route")).toHaveText("Jaipur, Agra, Delhi");
  const trip = await saved();
  expect(cities(trip)).toEqual(["Jaipur 2", "Agra 1", "Delhi 2"]);
  expect(trip.days).toBe(5);
});

test("budget: a missing fare is named until it's typed in", async () => {
  await page.goto(`/app/trips/${id}?tab=budget`);
  await expect(page.getByTestId("missing-fares")).toContainText("Agra to Delhi");
  await expect(page.getByTestId("missing-fares")).not.toContainText("Jaipur to Agra");
  await page.getByTestId("button-add-fares").click();
  await page.getByTestId("input-city-fare-2").fill("1200");
  await page.getByTestId("button-save-cities").click();
  await closed();
  await expect(page.getByTestId("missing-fares")).toHaveCount(0);
  expect((await saved()).places.map((p: any) => p.fare)).toEqual([undefined, 900, 1200]);
});

test("guest view and vote: the cities, never the fares", async ({ browser }) => {
  const { inviteToken } = (await call(page, "POST", `/api/v1/trips/${id}/invite`, {})).body;
  const guest = await visitor(browser);
  await guest.goto(`/join/${inviteToken}`);
  await expect(guest.getByTestId("trip-route")).toHaveText("Jaipur, Agra, Delhi");
  const joined = await call(guest, "POST", `/api/v1/trips/invite/${inviteToken}/join`, {
    displayName: "Ravi",
    over18: true,
    agreed: true,
  });
  expect(joined.status).toBeLessThan(300);
  await guest.goto(`/app/trips/${id}`);
  await expect(guest.getByTestId("guest-room-view")).toBeVisible();
  await expect(guest.getByTestId("guest-room-view")).toContainText("Jaipur to Agra");
  await expect(guest.getByTestId("guest-room-view")).not.toContainText("1,200");
  const taj = (await saved()).itinerary[2].activities[0];
  expect(taj.title).toBe("Taj Mahal");
  const sent = guest.waitForResponse(/itinerary\/vote/);
  await guest.getByTestId(`vote-in-${taj.id}`).click();
  expect((await sent).status()).toBe(200);
  expect(Object.values((await saved()).itinerary[2].activities[0].userVotes)).toEqual([1]);
  await guest.context().close();
});

test("reorder: days, stops and votes go with their city", async () => {
  await openCities();
  await page.getByTestId("button-city-up-1").click();
  await page.getByTestId("button-save-cities").click();
  await closed();
  const trip = await saved();
  expect(cities(trip)).toEqual(["Agra 1", "Jaipur 2", "Delhi 2"]);
  expect(trip.destination).toBe("Agra");
  expect(days(trip)).toEqual(["Taj Mahal", "Amber Fort", "Hawa Mahal", "Red Fort", "Lodhi Garden"]);
  expect(Object.values(trip.itinerary[0].activities[0].userVotes)).toEqual([1]);
  // Both journeys changed, so neither old fare is kept.
  expect(trip.places.map((p: any) => p.fare)).toEqual([undefined, undefined, undefined]);
});

test("edit: a city gets another day", async () => {
  await openCities();
  await page.getByTestId("input-city-days-1").fill("3");
  await page.getByTestId("button-save-cities").click();
  await closed();
  const trip = await saved();
  expect(cities(trip)).toEqual(["Agra 1", "Jaipur 3", "Delhi 2"]);
  expect(days(trip)).toEqual([
    "Taj Mahal",
    "Amber Fort",
    "Hawa Mahal",
    "",
    "Red Fort",
    "Lodhi Garden",
  ]);
});

test("remove a city: its stops are named, and nothing goes until you choose", async () => {
  await openCities();
  await page.getByTestId("button-city-remove-0").click();
  await page.getByTestId("button-save-cities").click();
  await expect(page.getByTestId("lost-stops")).toContainText("Taj Mahal");
  await expect(page.getByTestId("lost-stops")).toContainText("1 vote");
  expect(cities(await saved())).toHaveLength(3);
  await page.getByTestId("button-move-stops").click();
  await closed();
  const trip = await saved();
  expect(cities(trip)).toEqual(["Jaipur 3", "Delhi 2"]);
  const moved = trip.itinerary[0].activities.find((a: any) => a.title === "Taj Mahal");
  expect(Object.values(moved.userVotes)).toEqual([1]);
});

test("a pasted plan becomes a trip through its cities", async () => {
  await page.goto("/app/planner");
  await page.getByTestId("button-have-plan").click();
  await page
    .getByTestId("textarea-import")
    .fill("Day 1 Goa, Baga Beach. Day 2 Hampi, temple. Day 3 Stone Chariot.");
  await page.getByTestId("select-import-group-size").press("Enter");
  await page.keyboard.press("Enter");
  await page.getByTestId("button-read-plan").click();
  await expect(page.getByTestId("import-cities")).toBeVisible();
  await page.getByTestId("input-city-days-1").fill("1");
  await expect(page.getByTestId("button-save-import")).toBeDisabled();
  await page.getByTestId("input-city-days-1").fill("2");
  await page.getByTestId("button-save-import").click();
  await page.waitForURL(/trips\/[a-f0-9]{24}/);
  const trip = await saved(page.url().match(/[a-f0-9]{24}/)![0]);
  expect(cities(trip)).toEqual(["Goa 1", "Hampi 2"]);
  expect(days(trip)).toEqual(["Baga Beach", "Virupaksha Temple", "Stone Chariot"]);
});

test("an old trip to one place is as it was", async () => {
  const before = await saved(old);
  expect(before.places).toBeUndefined();
  await page.goto(`/app/trips/${old}`);
  await expect(page.getByTestId("tab-places")).toBeVisible();
  await expect(page.getByTestId("trip-route")).toHaveCount(0);
  await page.getByTestId("tab-budget").click();
  await expect(page.getByTestId("missing-fares")).toHaveCount(0);
  await page.goto(`/app/trips/${old}?edit=1`);
  await expect(page.getByTestId("input-edit-duration")).toHaveValue("2");
  const after = await saved(old);
  expect([after.destination, after.days, days(after)]).toEqual([
    "Goa",
    2,
    ["Baga Beach", "Fort Aguada"],
  ]);
  expect(after.places).toBeUndefined();
});
