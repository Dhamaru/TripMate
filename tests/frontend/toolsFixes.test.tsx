import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import { usePackingSaves } from "@/lib/packingSaves";
import { useAuthStore } from "@/store/authStore";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/hooks/useSocket", () => ({ useSocket: () => ({ current: null }) }));
vi.mock("@/hooks/usePresence", () => ({ usePresence: () => ({}) }));
vi.mock("@/components/maps/EmergencyMap", () => ({ default: () => null }));
import { EmergencyServices } from "@/components/EmergencyServices";
import { LanguageTranslator } from "@/components/LanguageTranslator";
import { OfflineMaps } from "@/components/OfflineMaps";
import { voiceFor } from "@/components/Translation";
import { seasonFor } from "@/lib/season";
import Packing from "@/pages/app/packing";

const show = (ui: JSX.Element) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
const scrolled = vi.fn();
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  vi.clearAllMocks();
  window.scrollTo = vi.fn() as never;
  window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled(this);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("Maps", () => {
  const found = [
    { name: "Fort Aguada", address: "Sinquerim, Goa", lat: 15.49, lon: 73.77 },
    { name: "Baga Beach", address: "Baga, Goa", lat: 15.55, lon: 73.75 },
  ];
  let posts: any[];
  let refuse: boolean;
  beforeEach(() => {
    posts = [];
    refuse = false;
    server.use(
      http.get("*/api/v1/map-pins", () =>
        HttpResponse.json([{ id: "p1", name: "My hotel", lat: 15.5, lng: 73.8, color: "#12100e" }]),
      ),
      http.post("*/api/v1/map-pins", async ({ request }) => {
        const body: any = await request.json();
        posts.push(body);
        return refuse
          ? HttpResponse.json({}, { status: 500 })
          : HttpResponse.json({ id: `new${posts.length}`, ...body }, { status: 201 });
      }),
      http.get("*/api/v1/places/search", () => HttpResponse.json({ items: found, total: 2 })),
      http.get("*/api/v1/trips", () => HttpResponse.json([])),
    );
    Object.defineProperty(navigator, "geolocation", {
      value: { watchPosition: () => 1, clearWatch: () => {}, getCurrentPosition: () => {} },
      configurable: true,
    });
  });
  const pins = () =>
    [...document.querySelectorAll<HTMLElement>(".leaflet-marker-icon")].map((m) => m.title).sort();
  const picked = () =>
    [...document.querySelectorAll<HTMLElement>(".leaflet-marker-icon.is-picked")].map(
      (m) => m.title,
    );
  const search = async () => {
    show(<OfflineMaps />);
    fireEvent.change(screen.getByLabelText("Find a place"), { target: { value: "Goa" } });
    fireEvent.submit(screen.getByLabelText("Find a place").closest("form")!);
    await waitFor(() => expect(pins()).toEqual(["Baga Beach", "Fort Aguada", "My hotel"]));
    return screen.getAllByTestId("maps-result");
  };

  it("saves a found place once, says so in the row and the pop-up, and lists it in Saved", async () => {
    const [row] = await search();
    const save = within(row).getByTestId("maps-save-pin");
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(save).toHaveTextContent("Saved"));
    fireEvent.click(save);
    expect(posts).toEqual([{ lat: 15.49, lng: 73.77, name: "Fort Aguada", color: "#12100e" }]);
    // One pin on the spot, not two.
    expect(pins()).toEqual(["Baga Beach", "Fort Aguada", "My hotel"]);
    fireEvent.click(document.querySelector('[title="Fort Aguada"]')!);
    const popup = document.querySelector<HTMLElement>(".leaflet-popup")!;
    expect(within(popup).getByText("Saved")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Saved", pressed: false }));
    expect(pins()).toEqual(["Fort Aguada", "My hotel"]);
  });

  it("saves from the pop-up, and offers it again when that fails", async () => {
    await search();
    fireEvent.click(document.querySelector('[title="Baga Beach"]')!);
    const save = within(document.querySelector<HTMLElement>(".leaflet-popup")!).getByText(
      "Save pin",
    );
    refuse = true;
    fireEvent.click(save);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Pin not saved" })),
    );
    await waitFor(() => expect(save).toHaveAttribute("aria-disabled", "false"));
    refuse = false;
    fireEvent.click(save);
    await waitFor(() => expect(save).toHaveTextContent("Saved"));
    expect(posts).toHaveLength(2);
  });

  it("marks the one you picked, and Saved shows only your pins", async () => {
    const [row, other] = await search();
    fireEvent.click(within(row).getByRole("button", { name: "Show" }));
    await waitFor(() => expect(picked()).toEqual(["Fort Aguada"]));
    expect(row).toHaveAttribute("aria-current", "true");
    fireEvent.click(document.querySelector('[title="Baga Beach"]')!);
    await waitFor(() => expect(picked()).toEqual(["Baga Beach"]));
    expect(other).toHaveAttribute("aria-current", "true");
    expect(row).not.toHaveAttribute("aria-current");

    fireEvent.click(screen.getByRole("button", { name: "Saved", pressed: false }));
    expect(pins()).toEqual(["My hotel"]);
    fireEvent.click(screen.getByRole("button", { name: "Search", pressed: false }));
    expect(pins()).toEqual(["Baga Beach", "Fort Aguada", "My hotel"]);
    expect(picked()).toEqual(["Baga Beach"]);
  });

  it("shows only where you're going during directions, and the rest after", async () => {
    await search();
    fireEvent.click(document.querySelector('[title="Fort Aguada"]')!);
    fireEvent.click(
      within(document.querySelector<HTMLElement>(".leaflet-popup")!).getByText("Directions"),
    );
    await waitFor(() => expect(pins()).toEqual(["Fort Aguada"]));
    fireEvent.click(await screen.findByTestId("live-stop"));
    await waitFor(() => expect(pins()).toEqual(["Baga Beach", "Fort Aguada", "My hotel"]));
  });
});

it("Emergency jumps to the first of each kind it found, and offers no others", async () => {
  const place = (id: string, type: string) => ({
    id,
    type,
    name: `Place ${id}`,
    address: "",
    phone: "",
    distance: "",
    latitude: 15,
    longitude: 73,
  });
  server.use(
    http.get("*/api/v1/emergency/:q", () =>
      HttpResponse.json({
        services: [place("h1", "hospital"), place("h2", "hospital"), place("m1", "pharmacy")],
        countryCode: "IN",
      }),
    ),
    http.get("*/api/v1/trips", () => HttpResponse.json([])),
  );
  show(<EmergencyServices location="Goa, India" />);
  const jump = await screen.findByTestId("emergency-jump");
  expect(
    within(jump)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Hospitals", "Pharmacies"]);
  fireEvent.click(within(jump).getByText("Pharmacies"));
  const row = screen.getByTestId("emergency-service-m1");
  expect(scrolled).toHaveBeenCalledWith(row);
  expect(row).toHaveFocus();
});

describe("Translate", () => {
  const voice = (lang: string, localService = true) =>
    ({ lang, localService, default: false }) as SpeechSynthesisVoice;
  const speech = (voices: SpeechSynthesisVoice[]) => {
    const all = { voices, speak: vi.fn(), cancel: vi.fn(), changed: () => {} };
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => all.voices,
      speak: all.speak,
      cancel: all.cancel,
      addEventListener: (_: string, f: () => void) => (all.changed = f),
      removeEventListener: () => {},
    });
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        constructor(public text: string) {}
      },
    );
    return all;
  };
  const translate = async () => {
    server.use(
      http.post("*/api/v1/translate", () =>
        HttpResponse.json({ translatedText: "यह कितने का है?" }),
      ),
    );
    show(<LanguageTranslator />);
    fireEvent.change(screen.getByLabelText("What do you want to say?"), {
      target: { value: "How much is this?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    await screen.findByTestId("translate-copy");
  };

  it("copies it, and shows it large", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    speech([]);
    await translate();
    fireEvent.click(screen.getByTestId("translate-copy"));
    await waitFor(() => expect(screen.getByTestId("translate-copy")).toHaveTextContent("Copied"));
    expect(writeText).toHaveBeenCalledWith("यह कितने का है?");
    fireEvent.click(screen.getByTestId("translate-large"));
    expect(screen.getByTestId("translate-large-text")).toHaveTextContent("यह कितने का है?");
    expect(screen.getByTestId("translate-large-text")).toHaveAttribute("lang", "hi");
  });

  it("offers Listen only once the device has a voice for the language", async () => {
    const device = speech([voice("en-IN"), voice("hi-IN", false)]);
    await translate();
    expect(screen.queryByTestId("translate-listen")).toBeNull();
    device.voices = [voice("en-IN"), voice("hi_IN")];
    act(() => device.changed());
    fireEvent.click(screen.getByTestId("translate-listen"));
    expect(device.speak.mock.calls[0][0]).toMatchObject({ text: "यह कितने का है?", lang: "hi_IN" });
    expect(screen.getByTestId("translate-listen")).toHaveTextContent("Stop");
  });

  it("doesn't take one language's voice for another", () => {
    expect(voiceFor([voice("mr-IN")], "m")).toBeUndefined();
    expect(voiceFor([voice("hi-IN")], "auto")).toBeUndefined();
  });
});

describe("Packing", () => {
  const ABROAD = ["Passport", "COVID / Vaccination Certificate", "Country-specific Visas"];
  let lists: any[];
  let saved: any[];
  let country: () => Response;
  beforeEach(() => {
    lists = [];
    saved = [];
    country = () => HttpResponse.json([{ address: { country_code: "fr" } }]);
    usePackingSaves.setState({ owner: "", drafts: {}, state: "idle" });
    useAuthStore.setState({ isAuthenticated: true, user: { id: "u1" } } as any);
    const keep = async ({ request, params }: any) => {
      const body = await request.json();
      saved.push(body);
      const list = { ...lists.find((l) => l.id === params.id), ...body };
      list.id ??= `l${lists.length}`;
      list.updatedAt = new Date().toISOString();
      lists = [...lists.filter((l) => l.id !== list.id), list];
      return HttpResponse.json(list);
    };
    server.use(
      http.get("*/api/v1/packing-lists", () => HttpResponse.json(lists)),
      http.get("*/api/v1/packing-lists/templates", () => HttpResponse.json([])),
      http.post("*/api/v1/packing-lists", keep),
      http.put("*/api/v1/packing-lists/:id", keep),
      http.get("*/api/v1/trips", () =>
        HttpResponse.json([
          { id: "goa", destination: "Goa, India", startDate: "2026-12-20T00:00:00.000Z" },
          { id: "paris", destination: "Paris, France", startDate: "2026-12-20T00:00:00.000Z" },
          { id: "sydney", destination: "Sydney, Australia", startDate: "2026-12-20T00:00:00.000Z" },
        ]),
      ),
      http.get("*/api/v1/geocode", ({ request }) =>
        /Goa/.test(request.url)
          ? HttpResponse.json([{ address: { country_code: "in" } }])
          : country(),
      ),
    );
  });
  afterEach(() => useAuthStore.setState({ isAuthenticated: false, user: null } as any));

  const open = async (trip?: string) => {
    cleanup();
    window.history.replaceState(null, "", trip ? `/?tripId=${trip}` : "/");
    show(<Packing />);
    await screen.findByRole("button", { name: /^Documents/ });
    const at =
      trip && { goa: "Goa, India", paris: "Paris, France", sydney: "Sydney, Australia" }[trip];
    if (at) await waitFor(() => expect(screen.getByLabelText("Which trip?")).toHaveTextContent(at));
    // Groups fold themselves once, just after the list first shows.
    fireEvent.click(await screen.findByRole("button", { name: /^Documents/, expanded: false }));
  };
  const shown = () =>
    screen
      .getAllByRole("checkbox")
      .map((b) => b.textContent!)
      .filter((n) => ABROAD.includes(n));
  const tick = async (name: string) => {
    const before = saved.length;
    fireEvent.click(screen.getByRole("checkbox", { name }));
    await waitFor(() => expect(saved.length).toBeGreaterThan(before), { timeout: 3000 });
    await waitFor(() => expect(usePackingSaves.getState().state).toBe("saved"));
  };

  it("leaves passport, visas and COVID out with no trip or one in India, not abroad", async () => {
    await open();
    expect(shown()).toEqual([]);
    await open("goa");
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(shown()).toEqual([]);
    await open("paris");
    await waitFor(() => expect(shown()).toEqual(ABROAD));
  });

  it("keeps them when nobody can say which country it is", async () => {
    country = () => HttpResponse.json({}, { status: 500 }) as never;
    await open("paris");
    await waitFor(() => expect(shown()).toEqual(ABROAD));
  });

  it("remembers a ticked passport across trips at home", async () => {
    await open("paris");
    await waitFor(() => expect(shown()).toEqual(ABROAD));
    await tick("Passport");
    await open("goa");
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(shown()).toEqual([]);
    await tick("PAN Card");
    expect(saved.at(-1).items.map((i: any) => i.name)).toEqual(expect.arrayContaining(ABROAD));
    await open("paris");
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Passport" })).toHaveAttribute(
        "aria-checked",
        "true",
      ),
    );
  });

  it("shows a list saved before this just as it was", async () => {
    const items = ["Aadhaar Card", ...ABROAD].map((name) => ({
      name,
      quantity: 1,
      packed: name === "Passport",
      is_mandatory: true,
      category: "Government / ID Documents",
    }));
    lists = [{ id: "d", name: "Travel Documents", season: "Documents", items }];
    await open();
    expect(shown()).toEqual(ABROAD);
    await open("goa");
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(shown()).toEqual(ABROAD);
    expect(saved).toEqual([]);
  });

  const seasonShown = () =>
    within(screen.getByRole("group", { name: "Season" })).getByRole("button", { pressed: true })
      .textContent;
  const at = (lat: string, code: string) => () =>
    HttpResponse.json([{ lat, lon: "1", address: { country_code: code } }]);
  const LATS = { Goa: at("15.3", "in"), Paris: at("48.85", "fr"), Sydney: at("-33.87", "au") };
  const located = () =>
    server.use(
      http.get("*/api/v1/geocode", ({ request }) =>
        Object.entries(LATS).find(([name]) => request.url.includes(name))![1](),
      ),
    );

  it.each([
    ["goa", "Summer", "Sunscreen"],
    ["paris", "Winter", "Thermal Wear"],
    ["sydney", "Summer", "Sunscreen"],
  ])("starts %s in December with %s", async (trip, season, item) => {
    located();
    await open(trip);
    await waitFor(() => expect(seasonShown()).toBe(season));
    fireEvent.change(screen.getByLabelText("Find an item"), { target: { value: item } });
    expect(await screen.findByRole("checkbox", { name: item })).toBeTruthy();
  });

  it("lets the season you tap win, for that trip only", async () => {
    located();
    await open("paris");
    await waitFor(() => expect(seasonShown()).toBe("Winter"));
    fireEvent.click(screen.getByRole("button", { name: "Spring" }));
    expect(seasonShown()).toBe("Spring");
    expect(await screen.findByRole("button", { name: /^Meds/ })).toBeTruthy();
  });

  it("offers nothing to tick until it knows the season, unless you tap one", async () => {
    let say = () => {};
    const wait = new Promise<void>((done) => (say = done));
    server.use(http.get("*/api/v1/geocode", async () => (await wait, LATS.Paris())));
    window.history.replaceState(null, "", "/?tripId=paris");
    show(<Packing />);
    expect(await screen.findByText("Starting your list")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Autumn" }));
    expect(screen.queryByText("Starting your list")).toBeNull();
    say();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(seasonShown()).toBe("Autumn");
  });

  it("leaves a trip list saved earlier alone", async () => {
    located();
    const items = [{ name: "Swimwear", quantity: 1, packed: true, category: "Clothing" }];
    lists = [{ id: "p", name: "Paris", season: "Summer", tripId: "paris", items }];
    await open("paris");
    await waitFor(() => expect(seasonShown()).toBe("Winter"));
    expect(screen.queryByRole("button", { name: /^Footwear/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Clothing/ }));
    expect(screen.getByRole("checkbox", { name: "Swimwear" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(saved).toEqual([]);
  });

  it("doesn't add your documents a second time from a template", async () => {
    const doc = { name: "PAN Card", quantity: 1, is_mandatory: true };
    server.use(
      http.get("*/api/v1/packing-lists/templates", () =>
        HttpResponse.json([
          { id: "t", name: "Beach", items: [doc, { name: "Towel", quantity: 1 }] },
        ]),
      ),
    );
    await open();
    fireEvent.keyDown(screen.getByRole("button", { name: "More" }), { key: "Enter" });
    fireEvent.click(await screen.findByText("Templates"));
    fireEvent.click(await screen.findByRole("button", { name: "Use" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use template" }));
    await waitFor(() => expect(screen.getByTestId("packed-count")).toHaveTextContent("0 of 6"));
  });

  it("opens the group of an item you add and scrolls to it, past a search or filter", async () => {
    await open();
    expect(screen.getByRole("button", { name: /^Misc/ })).toHaveAttribute("aria-expanded", "false");
    fireEvent.change(screen.getByLabelText("Find an item"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Packed" }));
    const input = screen.getByLabelText("Add an item");
    fireEvent.change(input, { target: { value: "Snorkel" } });
    fireEvent.submit(input.closest("form")!);
    const row = (await screen.findByRole("checkbox", { name: "Snorkel" })).closest(".pack-item");
    expect(screen.getByRole("button", { name: /^Misc/ })).toHaveAttribute("aria-expanded", "true");
    expect(scrolled).toHaveBeenCalledWith(row);
  });
});

it("works out the season from where and when", () => {
  const december = "2026-12-20T00:00:00.000Z";
  expect(seasonFor(15.3, december)).toBe("Summer"); // Goa
  expect(seasonFor(48.85, december)).toBe("Winter"); // Paris
  expect(seasonFor(-33.87, december)).toBe("Summer"); // Sydney
  const paris = (month: string) => seasonFor(48.85, `2026-${month}-01T00:00:00.000Z`);
  expect(["02", "03", "05", "06", "08", "09", "11", "12"].map(paris)).toEqual([
    "Winter",
    "Spring",
    "Spring",
    "Summer",
    "Summer",
    "Autumn",
    "Autumn",
    "Winter",
  ]);
  expect(seasonFor(-33.87, "2026-07-01")).toBe("Winter");
  expect(seasonFor(-33.87, "2026-04-01")).toBe("Autumn");
  expect([23.5, -23.5].map((lat) => seasonFor(lat, "2026-01-01"))).toEqual(["Summer", "Summer"]);
  expect(seasonFor(undefined, december)).toBe("Summer");
  expect(seasonFor(48.85, undefined)).toBe("Summer");
});
