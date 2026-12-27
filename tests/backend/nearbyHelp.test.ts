/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../server/config";
import { findNearbyHelp, forgetNearbyHelp } from "../../server/services/nearbyHelp";

const TOWNS = {
  Edinburgh: [55.953, -3.188, "gb"],
  Karimnagar: [18.435, 79.133, "in"],
  Madhapur: [17.441, 78.392, "in"],
} as const;

const place = (name: string, lat: number, lng: number) => ({
  place_id: name,
  name,
  vicinity: `${name} Road`,
  geometry: { location: { lat, lng } },
});
const reply = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});
const found = (...results: unknown[]) =>
  reply({ status: results.length ? "OK" : "ZERO_RESULTS", results });
const refused = (status: string) => reply({ status, results: [] });

/** Google answers from `google`; the country lookup answers `country`. */
function network(google: (url: string) => unknown, country = "in") {
  const fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes("maps.googleapis.com")) return google(url);
    if (url.includes("nominatim")) return reply({ address: { country_code: country } });
    throw new Error(`unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  forgetNearbyHelp();
  (config as any).GOOGLE_API_KEY = "test-key";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(Object.entries(TOWNS))("%s", (_name, [lat, lon, country]) => {
  const where = `${lat},${lon}`;

  it("lists what's there, nearest first, with the right country", async () => {
    network((url) => {
      if (url.includes("type=hospital"))
        return found(place("Far", lat + 0.03, lon), place("Close", lat + 0.01, lon));
      if (url.includes("type=police")) return found(place("Police", lat, lon));
      return found();
    }, country);
    const help = await findNearbyHelp(where);
    expect(help.services.map((s) => s.name)).toEqual(["Close", "Far", "Police"]);
    expect(help.failed).toEqual([]);
    expect(help.countryCode).toBe(country.toUpperCase());
  });

  it.each(["OVER_QUERY_LIMIT", "REQUEST_DENIED", "UNKNOWN_ERROR"])(
    "reports %s as a failed lookup, never as nothing there",
    async (status) => {
      network(() => refused(status), country);
      const help = await findNearbyHelp(where);
      expect(help.services).toEqual([]);
      expect([...help.failed].sort()).toEqual(["embassy", "hospital", "pharmacy", "police"]);
      expect(help.countryCode).toBe(country.toUpperCase());
      expect(vi.mocked(console.warn).mock.calls.flat().join()).toContain(status);
    },
  );

  it("says hospitals are missing when only that lookup was refused", async () => {
    network(
      (url) =>
        url.includes("type=hospital")
          ? refused("OVER_QUERY_LIMIT")
          : found(place("Police", lat, lon)),
      country,
    );
    const help = await findNearbyHelp(where);
    expect(help.failed).toEqual(["hospital"]);
    expect(help.services.some((s) => s.type === "police")).toBe(true);
  });
});

it("reports a timeout and no network as failed", async () => {
  network(() => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  expect((await findNearbyHelp("1,1")).failed).toHaveLength(4);
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
  const offline = await findNearbyHelp("1,1");
  expect(offline.failed).toHaveLength(4);
  expect(offline.countryCode).toBe("DEFAULT");
});

it("asks again after a failure, and remembers a full answer", async () => {
  let down = true;
  const fetchMock = network((url) =>
    url.includes("type=hospital") && down
      ? refused("OVER_QUERY_LIMIT")
      : found(place("Here", 16.5, 80.6)),
  );
  expect((await findNearbyHelp("16.5,80.6")).failed).toEqual(["hospital"]);
  down = false;
  expect((await findNearbyHelp("16.5,80.6")).failed).toEqual([]);
  const calls = fetchMock.mock.calls.length;
  await findNearbyHelp("16.5,80.6");
  expect(fetchMock.mock.calls.length).toBe(calls);
});

it("looks further out for a hospital, and is empty only when Google said so", async () => {
  network((url) =>
    url.includes("type=hospital") && url.includes("radius=25000")
      ? found(place("District Hospital", 16.6, 80.6))
      : found(),
  );
  const help = await findNearbyHelp("16.5,80.6");
  expect(help.services.map((s) => s.name)).toEqual(["District Hospital"]);
  expect(help.failed).toEqual([]);
});

it("keeps real missions and hospitals only, inside the radius", async () => {
  network((url) => {
    if (url.includes("embassy"))
      return found(
        place("Oaks Overseas", 16.49, 80.6),
        place("Consulate of Japan", 16.51, 80.6),
        place("U.S. Consulate General Hyderabad", 17.42, 78.33),
      );
    if (url.includes("type=hospital"))
      return found(
        place("Dr.NTR University of Health Sciences", 16.5, 80.6),
        place("University Hospital", 16.51, 80.6),
      );
    return found();
  });
  expect((await findNearbyHelp("16.5,80.6")).services.map((s) => s.name)).toEqual([
    "University Hospital",
    "Consulate of Japan",
  ]);
});

it("gets the country from the second service when the first refuses", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("nominatim")) return reply({}, 403);
      if (url.includes("photon"))
        return reply({ features: [{ properties: { countrycode: "GB" } }] });
      return found();
    }),
  );
  expect((await findNearbyHelp("55.9,-3.1")).countryCode).toBe("GB");
});
