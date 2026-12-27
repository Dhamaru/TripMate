import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, within, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import { usePackingSaves } from "@/lib/packingSaves";
import Packing from "@/pages/app/packing";
import { NotificationBell } from "@/components/NotificationBell";
import { browserName } from "@/pages/Sessions";
import { EmergencyServices } from "@/components/EmergencyServices";
import { LanguageTranslator } from "@/components/LanguageTranslator";
import { Toaster } from "@/components/ui/toaster";
import Profile from "@/pages/Profile";
import PublicTripPage from "@/pages/PublicTrip";
import { Glance } from "@/components/dashboard/Glance";
import { CollaboratorManager } from "@/components/collaboration/CollaboratorManager";
import { BudgetTracker } from "@/components/budget/BudgetTracker";
import WeatherPage from "@/pages/app/weather";
import { COUNTRY_SOS } from "@shared/emergencyNumbers";

vi.mock("@/hooks/useSocket", () => ({ useSocket: () => ({ current: null }) }));
vi.mock("@/hooks/usePresence", () => ({ usePresence: () => ({}) }));

let down = true;
beforeEach(() => {
  down = true;
  queryClient.clear();
  localStorage.clear();
  usePackingSaves.setState({ owner: "", drafts: {}, state: "idle" });
  const answer = (json: any) => () =>
    down ? HttpResponse.json({ error: "x" }, { status: 500 }) : HttpResponse.json(json);
  server.use(
    http.get(
      "*/api/v1/packing-lists",
      answer([
        {
          id: "l1",
          name: "My list",
          season: "Summer",
          items: [{ name: "My own snorkel", category: "Misc", quantity: 1, packed: true }],
        },
      ]),
    ),
    http.get("*/api/v1/packing-lists/templates", () => HttpResponse.json([])),
    http.get("*/api/v1/trips", () => HttpResponse.json([])),
    http.get("*/api/v1/auth/user", () => HttpResponse.json({ id: "u1" })),
    http.get("*/api/v1/notifications", answer({ notifications: [], unreadCount: 0 })),
  );
});
afterEach(cleanup);
const show = (ui: JSX.Element) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

it("never passes the starter list off as yours when your list didn't load", async () => {
  show(<Packing />);
  const again = await screen.findByTestId("button-retry-packing", {}, { timeout: 8000 });
  expect(screen.queryByText(/of \d+ packed/)).toBeNull();
  expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
  down = false;
  fireEvent.click(again);
  await screen.findByText(/of \d+ packed/);
}, 15000);

it("says notifications didn't load instead of that there are none", async () => {
  show(<NotificationBell />);
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
  await screen.findByText("Your notifications didn't load.", {}, { timeout: 8000 });
  down = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText(/^Nothing yet/);
}, 15000);

describe("emergency numbers", () => {
  const { common, police, medical, fire } = COUNTRY_SOS.IN;
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
  const answer = (countryCode: string, trips: any[] = []) =>
    server.use(
      http.get("*/api/v1/emergency/:q", () => HttpResponse.json({ services: [], countryCode })),
      http.get("*/api/v1/trips", () => HttpResponse.json(trips)),
      http.get("*/api/v1/geocode", ({ request }) =>
        HttpResponse.json([{ address: { country_code: /Goa/.test(request.url) ? "in" : "fr" } }]),
      ),
    );
  const sos = () => screen.getByTestId("button-sos").textContent;

  it("come from the table Before you go reads, whatever the server says", async () => {
    answer("IN");
    show(<EmergencyServices location="Somewhere" />);
    await waitFor(() => expect(sos()).toBe(`Emergency number in IndiaCall ${common}`));
    for (const n of [police, medical, fire]) expect(screen.getByText(n)).toBeInTheDocument();
  });

  it("are for the next trip when we don't know where you are", async () => {
    answer("DEFAULT", [
      { id: "3", destination: "Paris, France", startDate: day(40), endDate: day(42) },
      { id: "2", destination: "Goa, India", startDate: day(3), endDate: day(5) },
      { id: "1", destination: "Rome, Italy", startDate: day(-9), endDate: day(-7) },
    ]);
    show(<EmergencyServices />);
    await screen.findByText("Emergency number in India");
    expect(screen.getByTestId("sos-for-trip")).toHaveTextContent("For your trip to Goa.");
    expect(screen.getByText(police)).toBeInTheDocument();
  });

  it("aren't made up for a country we haven't checked, or no country", async () => {
    answer("IT");
    const { unmount } = show(<EmergencyServices location="Rome" />);
    await screen.findByText(/We don't have Italy's own numbers/);
    expect(sos()).toBe("Emergency numberCall 112");
    expect(screen.queryByText("Police")).toBeNull();
    unmount();
    answer("DEFAULT");
    show(<EmergencyServices location="Nowhere" />);
    expect(await screen.findByText(/Search for a place to see its own/)).toBeInTheDocument();
  });
});

describe("emergency lookups that fail", () => {
  const at = { lat: 18.435, lon: 79.133 };
  const police = {
    id: "p",
    name: "Town Police Station",
    type: "police",
    address: "",
    phone: "",
    latitude: 18.436,
    longitude: 79.133,
  };
  const page = (fullName = "Karimnagar, Telangana, India") =>
    show(<EmergencyServices location="Karimnagar" coords={at} fullName={fullName} />);
  const reply = (body: any, status = 200) =>
    server.use(
      http.get("*/api/v1/emergency/:q", () => HttpResponse.json(body, { status })),
      http.get("*/api/v1/trips", () => HttpResponse.json([])),
    );

  it("never read as nothing nearby, and keep the country's number", async () => {
    for (const cut of [
      () => reply({ services: [], failed: ["hospital", "police"], countryCode: "DEFAULT" }),
      () => reply({ error: "slow down" }, 429),
      () => server.use(http.get("*/api/v1/emergency/:q", () => HttpResponse.error())),
    ]) {
      queryClient.clear();
      reply({});
      cut();
      const { unmount } = page();
      const box = await screen.findByTestId("emergency-failed");
      expect(box).toHaveTextContent("We couldn't look up hospitals and police stations.");
      expect(screen.queryByTestId("emergency-none")).toBeNull();
      expect(screen.getByTestId("button-sos")).toHaveTextContent("Emergency number in India");
      expect(screen.getByTestId("link-search-google-maps-hospital")).toHaveAttribute(
        "href",
        "https://www.google.com/maps/search/hospitals/@18.435,79.133,14z",
      );
      unmount();
    }
  });

  it("show what did load, and Retry fills in the rest", async () => {
    reply({ services: [police], failed: ["hospital"], countryCode: "IN" });
    page();
    expect(await screen.findByText("Town Police Station")).toBeInTheDocument();
    expect(screen.getByTestId("link-search-google-maps-police")).toBeInTheDocument();
    expect(screen.getByTestId("emergency-failed")).toHaveTextContent("couldn't look up hospitals.");
    expect(screen.queryByTestId("emergency-none")).toBeNull();
    reply({
      services: [{ ...police, id: "h", name: "Civil Hospital", type: "hospital" }, police],
      failed: [],
      countryCode: "IN",
    });
    fireEvent.click(screen.getByTestId("button-emergency-retry"));
    expect(await screen.findByText("Civil Hospital")).toBeInTheDocument();
    expect(screen.queryByTestId("emergency-failed")).toBeNull();
  });

  it("are told apart from a place that really has nothing listed", async () => {
    reply({ services: [], failed: [], countryCode: "IN" });
    page();
    expect(await screen.findByTestId("emergency-none")).toHaveTextContent("within 25 km");
    expect(screen.queryByTestId("emergency-failed")).toBeNull();
  });
});

it("won't send a call for help that doesn't say where you are", async () => {
  const share = vi.fn();
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  server.use(
    http.get("*/api/v1/emergency/:q", () => HttpResponse.json({ services: [], countryCode: "IN" })),
  );
  const { unmount } = show(
    <>
      <EmergencyServices />
      <Toaster />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: /my location/i }));
  await screen.findByText("We don't know where you are yet");
  expect(share).not.toHaveBeenCalled();
  unmount();
  show(<EmergencyServices location="Panaji" />);
  fireEvent.click(screen.getByRole("button", { name: /my location/i }));
  await waitFor(() => expect(share).toHaveBeenCalledOnce());
  expect(share.mock.calls[0][0].text).toContain("Panaji");
  delete (navigator as any).share;
});

it("doesn't blame your spelling when the place lookup is down", async () => {
  let status = 500;
  server.use(http.get("*/api/v1/geocode", () => HttpResponse.json([], { status })));
  show(<WeatherPage />);
  const search = () => {
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "Panaji" } });
    fireEvent.submit(box.closest("form")!);
  };
  search();
  await screen.findByText(/We couldn't look that up/);
  status = 200;
  search();
  await screen.findByText(/We couldn't find that place/);
});

it("says translating needs a connection instead of waiting in silence", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  show(
    <>
      <LanguageTranslator />
      <Toaster />
    </>,
  );
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Where is the bus?" } });
  fireEvent.click(screen.getAllByRole("button", { name: /^translate/i })[0]);
  await screen.findByText(/You're offline/);
  online.mockRestore();
  server.use(http.post("*/api/v1/translate", () => HttpResponse.json({})));
  fireEvent.click(screen.getAllByRole("button", { name: /^translate/i })[0]);
  await screen.findByText(/No translation came back/);
});

it.each([
  ["Mozilla/5.0 (Windows NT 10.0) Chrome/147.0 Safari/537.36 Edg/147.0", "Edge on Windows"],
  ["Mozilla/5.0 (Linux; Android 15) Chrome/147.0 Mobile Safari/537.36", "Chrome on Android"],
  [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18 Safari/604",
    "Safari on iPhone",
  ],
  ["curl/8", ""],
])("names the browser in %s", (agent, name) => expect(browserName(agent)).toBe(name));

describe("packing", () => {
  const open = async () => {
    down = false;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    show(
      <>
        <Packing />
        <Toaster />
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Documents/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Misc/ }));
  };
  const count = () => screen.getByTestId("packed-count").textContent?.trim();

  it("keeps what was already ticked, and counts ticks that land together", async () => {
    await open();
    expect(count()).toBe("1 of 6 packed");
    const boxes = screen.getAllByRole("checkbox").filter((b) => b.ariaChecked !== "true");
    act(() => boxes.slice(0, 5).forEach((b) => b.click()));
    expect(count()).toBe("6 of 6 packed");
  });

  it("renames, deletes, and puts back with its tick", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const name = screen.getByLabelText("Rename My own snorkel");
    fireEvent.change(name, { target: { value: "Fins" } });
    fireEvent.blur(name);
    fireEvent.click(screen.getByRole("button", { name: "Remove Fins" }));
    expect(count()).toBe("0 of 5 packed");
    fireEvent.click(await screen.findByTestId("undo-delete-item"));
    expect(count()).toBe("1 of 6 packed");
    expect(screen.getByLabelText("Rename Fins")).toBeTruthy();
  });
});

describe("a failure never reads as empty", () => {
  const trip: any = { id: "t1", destination: "Goa", itinerary: [], days: 3, budget: 0 };
  const flaky = (path: string, json: any) =>
    server.use(
      http.get(path, () =>
        down ? HttpResponse.json({ error: "x" }, { status: 500 }) : HttpResponse.json(json),
      ),
    );

  it("profile: no blank form to save over what's there", async () => {
    flaky("*/api/v1/auth/user", { id: "u1", firstName: "Asha", email: "a@example.com" });
    show(<Profile />);
    const again = await screen.findByTestId("button-retry-profile");
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
    down = false;
    fireEvent.click(again);
    expect(await screen.findByRole("heading", { name: "Asha" })).toBeTruthy();
  });

  it("who's on the trip", async () => {
    flaky("*/api/v1/trips/t1/collaborators", []);
    show(<CollaboratorManager tripId="t1" ownerId="u1" startOpen />);
    const failed = await screen.findByText("The list of who's in didn't load.");
    expect(screen.queryByTestId("crew-empty")).toBeNull();
    down = false;
    fireEvent.click(within(failed.parentElement!).getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("crew-empty")).toBeTruthy();
  });

  it("home: the packing button doesn't claim you haven't started", async () => {
    show(<Glance trip={trip} />);
    const failed = await screen.findByTestId("glance-packing-failed");
    expect(screen.getByTestId("glance-packing").textContent).toBe("Packing");
    down = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.getByTestId("glance-packing").textContent).toBe("Start packing"),
    );
  });

  it("budget: the spending check says it's missing, and comes back", async () => {
    flaky("*/api/v1/trips/t1/budget-forecast", { burnRate: 1.5 });
    show(<BudgetTracker trip={trip} />);
    const failed = await screen.findByText("The check on how fast you're spending didn't load.");
    down = false;
    fireEvent.click(within(failed.parentElement!).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Spending 50% faster than planned")).toBeTruthy();
  });

  it("a shared trip and a deleted one are told apart", async () => {
    server.use(
      http.get("*/api/v1/trips/public/:id", () =>
        HttpResponse.json({ error: "x" }, { status: down ? 503 : 404 }),
      ),
    );
    show(<PublicTripPage />);
    expect(await screen.findByTestId("shared-error")).toBeTruthy();
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("shared-missing")).toBeTruthy();
  });
});
