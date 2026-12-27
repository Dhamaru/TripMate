/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../server/config";
import { findNearbyHelp, forgetNearbyHelp } from "../../server/services/nearbyHelp";

const TOWNS = {
  Edinburgh: [55.953, -3.188, "gb"],
  Karimnagar: [18.435, 79.133, "in"],
  Madhapur: [17.441, 78.392, "in"],
} as const;

const place = (name: string, lat: number, lng: number, ...types: string[]) => ({
  place_id: name,
  name,
  vicinity: `${name} Road`,
  types: types.length
    ? types
    : [/police/i.test(name) ? "police" : /consul|overseas/i.test(name) ? "embassy" : "hospital"],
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
        return found(
          place("Far Hospital", lat + 0.03, lon),
          place("Close Hospital", lat + 0.01, lon),
        );
      if (url.includes("type=police")) return found(place("Police", lat, lon));
      return found();
    }, country);
    const help = await findNearbyHelp(where);
    expect(help.services.map((s) => s.name)).toEqual(["Close Hospital", "Far Hospital", "Police"]);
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
      : found(place("Here Hospital", 16.5, 80.6)),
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

// What the live page showed near Vijayawada on 27 December 2026.
describe("around Vijayawada", () => {
  const near = (kind: string, ...rows: [string, ...string[]][]) => {
    network((url) =>
      url.includes(`type=${kind}`)
        ? found(...rows.map(([name, ...types]) => place(name, 16.53, 80.63, ...types)))
        : found(),
    );
    return findNearbyHelp("16.53,80.63").then((h) => h.services.map((s) => s.name));
  };
  const hospital = ["hospital", "health", "point_of_interest", "establishment"] as const;
  const police = ["police", "point_of_interest", "establishment"] as const;

  it("lists hospitals, not a cord blood bank or a homeopathy clinic", async () => {
    expect(
      await near(
        "hospital",
        ["Cordlife Cord Blood Bank Vijayawada", ...hospital],
        ["LifeCell International, Stem Cell Banking", ...hospital],
        ["Dr. Care Homeopathy Clinic", ...hospital],
        ["Homeocare International Hospital", ...hospital],
        ["Vasan Eye Care Hospital", ...hospital],
        ["Sri Sai Dental Hospital", "dentist", ...hospital],
        ["Vijaya Diagnostic Centre", ...hospital],
        ["Lakshmi Nivas", ...hospital],
        ["Government General Hospital", ...hospital],
        ["Manipal Hospitals", "doctor", ...hospital],
        ["Siddhartha Medical College", ...hospital],
      ),
    ).toEqual(["Government General Hospital", "Manipal Hospitals", "Siddhartha Medical College"]);
  });

  it("lists police stations, not a house or a street", async () => {
    expect(
      await near(
        "police",
        ["Venkateswara Rao House", ...police],
        ["SI of Police Residence", ...police],
        ["Police Colony Road", "route"],
        ["Police Station Road", ...police],
        ["Police Quarters", ...police],
        ["Police Station", "premise", ...police],
        ["Governorpet Police Station", ...police],
        ["Traffic Police Station, Bandar Road", ...police],
      ),
    ).toEqual(["Governorpet Police Station", "Traffic Police Station, Bandar Road"]);
  });

  it("leaves out what Google files as something else, or as closed", async () => {
    network((url) =>
      url.includes("type=hospital")
        ? found(
            place("City Hospital", 16.53, 80.63, "store"),
            { ...place("Old Hospital", 16.53, 80.63), business_status: "CLOSED_PERMANENTLY" },
            place("Andhra Hospitals", 16.53, 80.63),
          )
        : found(),
    );
    const { services } = await findNearbyHelp("16.53,80.63");
    expect(services.map((s) => s.name)).toEqual(["Andhra Hospitals"]);
  });
});

describe("who comes first, and what counts as a pharmacy", () => {
  // Each one a little further away than the last.
  const inOrder = async (kind: string, names: string[]) => {
    network((url) =>
      url.includes(`type=${kind}`)
        ? found(...names.map((name, i) => place(name, 16.53 + i * 0.001, 80.63, kind)))
        : found(),
    );
    return (await findNearbyHelp("16.53,80.63")).services.map((s) => s.name);
  };

  it("puts regular police stations before nearer traffic police", async () => {
    expect(
      await inOrder("police", [
        "Traffic Police Station",
        "2nd Traffic Police Station, Bandar Road",
        "Governorpet Police Station",
        "Two Town Police Station",
      ]),
    ).toEqual([
      "Governorpet Police Station",
      "Two Town Police Station",
      "Traffic Police Station",
      "2nd Traffic Police Station, Bandar Road",
    ]);
  });

  it("puts general hospitals before nearer ENT and maternity ones", async () => {
    expect(
      await inOrder("hospital", [
        "Sri Sai ENT Hospital",
        "Government Maternity Hospital",
        "Rainbow Children's Hospital",
        "Sacred Heart Hospital",
        "Aayush Ortho & Multi Speciality Hospital",
        "Kent Hospital",
      ]),
    ).toEqual([
      "Sacred Heart Hospital",
      "Aayush Ortho & Multi Speciality Hospital",
      "Kent Hospital",
      "Sri Sai ENT Hospital",
      "Government Maternity Hospital",
      "Rainbow Children's Hospital",
    ]);
  });

  it("doesn't lose a general hospital behind six nearer specialists", async () => {
    const ents = Array.from({ length: 7 }, (_, i) => `ENT Hospital ${i}`);
    expect((await inOrder("hospital", [...ents, "City Hospital"]))[0]).toBe("City Hospital");
  });

  it("leaves out a chemical supplier filed as a pharmacy", async () => {
    const real = [
      "Apollo Pharmacy",
      "MedPlus",
      "Sri Lakshmi Medicals",
      "Sai Medical & General Stores",
    ];
    expect(
      await inOrder("pharmacy", [
        "Acid India",
        "Vijaya Chemicals",
        "Lakshmi Traders",
        "Coastal Pharmaceuticals Pvt Ltd",
        "Care Homeo Pharmacy",
        "Krishna Surgicals",
        ...real,
      ]),
    ).toEqual(real);
    forgetNearbyHelp();
    const abroad = [
      "Boots",
      "Farmacia Centrale",
      "Pharmacie du Marché",
      "Löwen-Apotheke",
      "さくら薬局",
    ];
    expect(await inOrder("pharmacy", abroad)).toEqual(abroad);
  });
});

it("knows hospitals and police by their names in other countries", async () => {
  const names = {
    hospital: ["Hôpital Lariboisière", "Ospedale San Carlo", "Klinikum Mitte", "東京病院"],
    police: ["Gendarmerie nationale", "Carabinieri Roma", "Polizeirevier 1", "渋谷警察署"],
  };
  network((url) => {
    const kind = /type=(hospital|police)/.exec(url)?.[1] as "hospital" | "police" | undefined;
    return kind ? found(...names[kind].map((n) => place(n, 48.85, 2.35, kind))) : found();
  });
  const { services } = await findNearbyHelp("48.85,2.35");
  expect(services.map((s) => s.name)).toEqual([...names.hospital, ...names.police]);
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
