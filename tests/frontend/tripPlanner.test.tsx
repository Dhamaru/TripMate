import { useAsking } from "@/lib/askFirst";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup, act } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse, delay } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import { applyCosts, suggestedBudget, checkBudget, type CostInputs } from "@shared/tripCost";
import { Toaster } from "@/components/ui/toaster";
import TripPlanner from "@/pages/TripPlanner";

const createTrip = vi.fn();
let user: any = { id: "u1", homeCity: "Surat" };
vi.mock("@/store", () => ({
  useAuthStore: () => ({ user, isLoading: false, isAuthenticated: true }),
  useTripStore: () => ({ createTrip }),
}));
vi.mock("@/hooks/useUserLocation", () => ({ useUserLocation: () => null }));

const inputsFor = (u: URL): CostInputs => ({
  destination: u.searchParams.get("destination")!,
  days: Number(u.searchParams.get("days")),
  people: Number(u.searchParams.get("people")),
  currency: "INR",
  fx: 1,
  fares: u.searchParams.get("origin")
    ? { usual: { mode: "bus", total: 700 }, cheapest: { mode: "bus", total: 700 } }
    : null,
});
const planFrom = (body: any, name: string, planner = "main") =>
  applyCosts(
    {
      planner,
      destination: body.destination,
      days: body.days,
      persons: body.persons,
      itinerary: Array.from({ length: body.days }, (_, i) => ({
        day: i + 1,
        activities: [{ title: `${name} ${i + 1}`, time: "09:00 AM", type: "park" }],
      })),
    },
    {
      destination: body.destination,
      days: body.days,
      people: body.persons,
      budget: body.budget,
      currency: "INR",
      fx: 1,
      fares: null,
    },
  );

let sent: any[] = [];
let respond: (body: any) => any;
beforeEach(() => {
  sent = [];
  user = { id: "u1", homeCity: "Surat" };
  createTrip.mockReset().mockResolvedValue({ id: "t1" });
  respond = (body) => HttpResponse.json(planFrom(body, `Stop v${sent.length}`));
  queryClient.clear();
  sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  history.replaceState(null, "", "/app/planner");
  server.use(
    http.get("*/api/v1/trips/cost-inputs", ({ request }) =>
      HttpResponse.json(inputsFor(new URL(request.url))),
    ),
    http.post("*/api/v1/trips/generate-itinerary", async ({ request }) => {
      const body: any = await request.json();
      sent.push(body);
      return respond(body);
    }),
  );
});
afterEach(cleanup);

const open = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <TripPlanner />
    </QueryClientProvider>,
  );
const type = (id: string, value: string) =>
  fireEvent.change(screen.getByTestId(id), { target: { value } });
const value = (id: string) => (screen.getByTestId(id) as HTMLInputElement).value;
const submit = () => fireEvent.click(screen.getByTestId("button-create-trip"));
async function drafted() {
  open();
  type("input-destination", "Vadodara");
  type("input-duration", "3");
  type("input-budget", "20000");
  submit();
  await screen.findByText("Stop v1 1");
}

describe("trip planner form", () => {
  it("needs only a place and days, and shows what it suggests for the rest", async () => {
    open();
    expect(value("input-origin")).toBe("Surat");
    expect(value("input-group-size")).toBe("1");
    expect(screen.getByTestId("travel-style-mixed").getAttribute("aria-pressed")).toBe("true");
    type("input-destination", "Vadodara");
    type("input-duration", "7");
    const u = new URL("http://x/?destination=Vadodara&days=7&people=1&origin=Surat");
    const suggested = suggestedBudget(inputsFor(u));
    await waitFor(() => expect(value("input-budget")).toBe(String(suggested)), { timeout: 3000 });
    submit();
    await screen.findByText("Stop v1 1");
    expect(sent[0]).toMatchObject({ origin: "Surat", persons: 1, typeOfTrip: "mixed" });
    expect(sent[0].budget).toBeUndefined(); // the server suggests the same one
    expect(screen.getByTestId("cost-summary").textContent).toContain("of the suggested");
  });

  it("never changes a typed value, and suggests again once it's cleared", async () => {
    open();
    type("input-destination", "Vadodara");
    type("input-duration", "7");
    type("input-budget", "12345");
    type("input-origin", "");
    type("input-group-size", "3");
    await act(() => new Promise((r) => setTimeout(r, 900)));
    expect(value("input-budget")).toBe("12345");
    expect(value("input-origin")).toBe("");
    expect(value("input-group-size")).toBe("3");
    type("input-budget", "");
    fireEvent.blur(screen.getByTestId("input-budget"));
    await waitFor(() => expect(Number(value("input-budget"))).toBeGreaterThan(12345));
  });

  it("offers fewer days or more money, without drafting", async () => {
    open();
    type("input-destination", "Vadodara");
    type("input-duration", "7");
    type("input-budget", "6000");
    submit();
    const box = await screen.findByTestId("budget-too-low");
    const u = new URL("http://x/?destination=Vadodara&days=7&people=1&origin=Surat");
    const check = checkBudget({ ...inputsFor(u), budget: 6000 });
    expect(box.textContent).toContain(check.lowestTotal.toLocaleString("en-IN"));
    expect(sent).toHaveLength(0);
    expect(value("input-budget")).toBe("6000");
    fireEvent.click(screen.getByTestId("button-fewer-days"));
    await screen.findByText("Stop v1 1");
    expect(sent[0]).toMatchObject({ days: check.maxDays, budget: 6000 });
  });

  it("drafts anyway at their number, and says it's likely over", async () => {
    open();
    type("input-destination", "Rishikesh");
    type("input-duration", "7");
    type("input-budget", "6000");
    submit();
    const box = await screen.findByTestId("budget-too-low");
    // No cheapest room price for Rishikesh, so the lowest total isn't exact.
    expect(box.textContent).toContain("approximate");
    expect(screen.getByTestId("prices-checked").textContent).toContain("25 December 2026");
    fireEvent.click(screen.getByTestId("button-draft-anyway"));
    await screen.findByText("Stop v1 1");
    expect(sent[0]).toMatchObject({ days: 7, budget: 6000, anyway: true });
    const cost = screen.getByTestId("cost-summary").textContent;
    expect(cost).toContain("Likely over budget");
    expect(cost).toContain("₹6,000");
    fireEvent.click(screen.getByTestId("button-another-draft"));
    await screen.findByText("Stop v2 1");
    expect(sent[1]).toMatchObject({ budget: 6000, anyway: true });
  });

  it.each([
    [
      "has no prices for the place",
      () => HttpResponse.json(null),
      "no cost estimate for Osaka yet",
    ],
    [
      "couldn't look them up",
      () => HttpResponse.json({}, { status: 503 }),
      "couldn't look up prices for Osaka",
    ],
  ])("says so when it %s", async (_name, reply, says) => {
    server.use(http.get("*/api/v1/trips/cost-inputs", reply));
    respond = (body) => {
      const plan: any = planFrom(body, "Stop v1");
      return HttpResponse.json({ ...plan, cost: undefined, costBreakdown: undefined });
    };
    open();
    type("input-destination", "Osaka");
    type("input-duration", "2");
    submit();
    await screen.findByText("Stop v1 1");
    expect(screen.getByTestId("cost-summary").textContent).toContain(says);
  });
});

describe("draft view", () => {
  it("puts the cost above the days and the buttons below them", async () => {
    await drafted();
    const after = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const days = document.querySelectorAll(".plan-day");
    expect(after(screen.getByTestId("cost-summary"), days[0])).toBe(true);
    expect(after(days[2], screen.getByTestId("draft-actions"))).toBe(true);
    expect(screen.getAllByText("Save trip")).toHaveLength(1);
  });

  it("goes back to the filled-in form, and back again", async () => {
    await drafted();
    fireEvent.click(screen.getByTestId("button-change-details"));
    expect(value("input-destination")).toBe("Vadodara");
    expect(value("input-duration")).toBe("3");
    expect(value("input-budget")).toBe("20000");
    fireEvent.click(screen.getByTestId("button-back-to-draft"));
    expect(screen.getByText("Stop v1 1")).toBeTruthy();
  });

  it("keeps the draft while another loads, then swaps it", async () => {
    await drafted();
    respond = async (body) => {
      await delay(150);
      return HttpResponse.json(planFrom(body, "Newer stop"));
    };
    fireEvent.click(screen.getByTestId("button-another-draft"));
    await screen.findByText("Drafting another");
    expect(screen.getByText("Stop v1 1")).toBeTruthy();
    await screen.findByText("Newer stop 1");
    expect(sent[1]).toMatchObject({ fresh: true, budget: 20000 });
  });

  it.each([
    ["an error", () => HttpResponse.json({ error: "no" }, { status: 500 })],
    ["too many requests", () => HttpResponse.json({ error: "Wait" }, { status: 429 })],
    ["only a stand-in plan", (b: any) => HttpResponse.json(planFrom(b, "Backup", "backup"))],
  ])("keeps the draft after %s", async (_name, answer) => {
    await drafted();
    respond = answer;
    fireEvent.click(screen.getByTestId("button-another-draft"));
    await waitFor(() => expect(sent).toHaveLength(2));
    await screen.findByText("Try another draft");
    expect(screen.getByText("Stop v1 1")).toBeTruthy();
  });

  it("asks before leaving, until it's saved", async () => {
    const unload = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    await drafted();
    expect(unload()).toBe(true);
    history.pushState(null, "", "/app/home");
    expect(location.pathname).toBe("/app/planner");
    expect(useAsking.getState().question?.title).toMatch(/Leave your Vadodara draft/);
    useAsking.getState().answer(false);
    fireEvent.click(screen.getByTestId("button-save-trip"));
    await waitFor(() => expect(location.pathname).toBe("/app/trips/t1"));
    expect(useAsking.getState().question).toBeNull();
    expect(unload()).toBe(false);
    expect(createTrip.mock.calls[0][0]).toMatchObject({
      destination: "Vadodara",
      days: 3,
      groupSize: 1,
      budget: 20000,
      travelStyle: "standard",
    });
  });

  it("saves what was drafted, not later edits to the form", async () => {
    await drafted();
    fireEvent.click(screen.getByTestId("button-change-details"));
    type("input-duration", "9");
    fireEvent.click(screen.getByTestId("button-back-to-draft"));
    fireEvent.click(screen.getByTestId("button-save-trip"));
    await waitFor(() => expect(createTrip).toHaveBeenCalled());
    expect(createTrip.mock.calls[0][0].days).toBe(3);
  });

  it.each([201, 500])("saves the ticked packing items with the trip (%i)", async (status) => {
    const lists: any[] = [];
    server.use(
      http.post("*/api/v1/packing-lists", async ({ request }) => {
        lists.push(await request.json());
        return HttpResponse.json({}, { status });
      }),
    );
    respond = (body) =>
      HttpResponse.json({ ...planFrom(body, "Stop v1"), packingList: ["Hat", "Torch", "Shoes"] });
    await drafted();
    fireEvent.click(screen.getByTestId("checkbox-pack-1"));
    fireEvent.click(screen.getByTestId("button-save-trip"));
    await waitFor(() => expect(lists).toHaveLength(1));
    expect(lists[0].tripId).toBe("t1");
    expect(lists[0].items.map((i: any) => i.name)).toEqual(["Hat", "Shoes"]);
    expect(createTrip).toHaveBeenCalledTimes(1); // a failed list doesn't undo or repeat the trip
    expect(createTrip.mock.calls[0][0]).not.toHaveProperty("toPack");
  });
});

describe("while drafting", () => {
  const start = () => {
    open();
    type("input-destination", "Vadodara");
    type("input-duration", "3");
    type("input-budget", "20000");
    submit();
  };

  it("can be cancelled, with every answer still there", async () => {
    respond = async (body) => {
      await delay(300);
      return HttpResponse.json(planFrom(body, "Late stop"));
    };
    const fetched = vi.spyOn(globalThis, "fetch");
    start();
    await waitFor(() => expect(sent).toHaveLength(1));
    const call = fetched.mock.calls.find(([url]) => String(url).endsWith("generate-itinerary"))!;
    expect(call[1]!.signal!.aborted).toBe(false);
    fireEvent.click(screen.getByTestId("button-cancel-draft"));
    expect(call[1]!.signal!.aborted).toBe(true); // which is what stops the server
    fetched.mockRestore();
    await screen.findByTestId("button-create-trip");
    expect([value("input-destination"), value("input-duration"), value("input-budget")]).toEqual([
      "Vadodara",
      "3",
      "20000",
    ]);
    await act(() => new Promise((r) => setTimeout(r, 500)));
    expect(screen.queryByText("Late stop 1")).toBeNull(); // the late answer changes nothing
    expect(sent).toHaveLength(1); // and no backup was asked for
  });

  it("shows the server's steps as they come, and the place meanwhile", async () => {
    server.use(
      http.get("*/api/v1/geocode", () =>
        HttpResponse.json([{ address: { country_code: "in", state: "Gujarat" } }]),
      ),
    );
    let step!: (line: object) => void;
    let end!: () => void;
    respond = (body) => {
      const bytes = new TextEncoder();
      const stream = new ReadableStream({
        start(c) {
          step = (line) => c.enqueue(bytes.encode(`${JSON.stringify(line)}\n`));
          end = () => {
            step({ plan: planFrom(body, "Streamed stop") });
            c.close();
          };
        },
      });
      return new HttpResponse(stream, { headers: { "Content-Type": "application/x-ndjson" } });
    };
    start();
    await waitFor(() => expect(step).toBeTruthy());
    const said = () => screen.getByTestId("draft-stage").textContent;
    expect(said()).toBe("Drafting 3 days in Vadodara");
    step({ stage: "draft" });
    await waitFor(() => expect(said()).toBe("Writing your 3 days in Vadodara"));
    await waitFor(() =>
      expect(screen.getByTestId("place-facts").textContent).toContain("Gujarati"),
    );
    expect(screen.getByTestId("place-facts").textContent).toContain("112");
    end();
    expect(await screen.findByText("Streamed stop 1")).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it("cancelling another draft keeps the one on screen", async () => {
    await drafted();
    respond = async (body) => {
      await delay(200);
      return HttpResponse.json(planFrom(body, "Late stop"));
    };
    fireEvent.click(screen.getByTestId("button-another-draft"));
    fireEvent.click(await screen.findByTestId("button-cancel-draft"));
    await screen.findByText("Try another draft");
    await act(() => new Promise((r) => setTimeout(r, 350)));
    expect(screen.getByText("Stop v1 1")).toBeTruthy();
  });

  it("says it's still working after 45 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    respond = () => delay("infinite");
    start();
    await waitFor(() => expect(screen.getByTestId("drafting").textContent).toContain("a minute"));
    await act(() => vi.advanceTimersByTimeAsync(44_000));
    expect(screen.queryByText(/Still working/)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(screen.getByText(/Still working/)).toBeTruthy();
    vi.useRealTimers();
  });

  it.each([
    ["the server is down", () => HttpResponse.json({}, { status: 500 }), /didn't come through/],
    [
      "there's nothing there",
      () => HttpResponse.json({ error: "no_places", destination: "Vadodara" }),
      /couldn't find real places/,
    ],
  ])("says which it is when %s, and keeps the form", async (_name, answer, message) => {
    respond = answer;
    server.use(
      http.post("*/api/tools/planTrip", () => HttpResponse.json({}, { status: 500 })),
      http.get("*/api/v1/places/search", () => HttpResponse.json({ items: [] })),
    );
    render(<Toaster />);
    start();
    await screen.findByText(message);
    expect(value("input-destination")).toBe("Vadodara");
  });

  it("keeps the form through a refresh, for the same person only", async () => {
    open();
    type("input-destination", "Vadodara");
    type("input-duration", "4");
    type("input-group-size", "3");
    cleanup();
    open();
    expect(value("input-destination")).toBe("Vadodara");
    expect(value("input-duration")).toBe("4");
    expect(value("input-group-size")).toBe("3");
    cleanup();
    user = { id: "u2" };
    open();
    expect(value("input-destination")).toBe("");
  });
});
