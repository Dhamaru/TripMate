/** Food stops to check, in the preview of a pasted plan and on the trip. Places are a stand-in. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import TripPlanner from "@/pages/TripPlanner";
import { ItineraryManager } from "@/components/itinerary/ItineraryManager";
import { useAuthStore } from "@/store";

const user = { id: "u1", _id: "u1", firstName: "Priya", dietaryPreferences: ["Vegan"] };
const lunch = {
  id: "lunch",
  title: "Lunch at Britto's",
  time: "1:00 PM",
  type: "restaurant",
  cost: 1200,
  address: "Baga Beach, Goa",
  localTip: "Try the crab",
  dietCheck: ["Vegan"],
};
const days = [
  {
    day: 1,
    dayIndex: 0,
    activities: [{ id: "beach", title: "Baga Beach", time: "10:00 AM" }, lunch],
  },
];
let searches: URLSearchParams[];
let sent: { url: string; body: any }[];
let found: () => Response;

beforeEach(() => {
  queryClient.clear();
  sessionStorage.clear();
  searches = [];
  sent = [];
  found = () =>
    HttpResponse.json({
      items: [
        { id: "0", name: "Britto's", address: "Baga" },
        {
          id: "1",
          name: "Bean Me Up",
          address: "Vagator, Goa",
          location: { lat: 15.6, lng: 73.7 },
        },
      ],
    });
  Element.prototype.scrollIntoView = vi.fn();
  history.replaceState(null, "", "/app/planner");
  useAuthStore.setState({ user: user as any, isAuthenticated: true, isLoading: false });
  const keep = async ({ request }: { request: Request }) => {
    sent.push({ url: new URL(request.url).pathname, body: await request.json() });
    return HttpResponse.json({ id: "t1", itinerary: days });
  };
  server.use(
    http.get("*/api/v1/places/search", ({ request }) => {
      searches.push(new URL(request.url).searchParams);
      return found();
    }),
    http.post("*/api/v1/trips/parse-schedule", async ({ request }) => {
      sent.push({ url: "parse", body: await request.json() });
      return HttpResponse.json({ destination: "Goa", days: 1, itinerary: days });
    }),
    http.post("*/api/v1/trips", keep),
    http.put("*/api/v1/trips/t1/itinerary/activity/lunch", keep),
  );
});

async function preview() {
  render(
    <QueryClientProvider client={queryClient}>
      <TripPlanner />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "I have a plan" }));
  fireEvent.change(screen.getByLabelText("Paste your plan"), {
    target: { value: "Day 1 in Goa: Baga Beach, then lunch at Britto's" },
  });
  const form = document.getElementById("import-schedule")!.closest("form")!;
  // The first dropdown is the group size.
  fireEvent.change(form.querySelector("select")!, { target: { value: "2" } });
  fireEvent.submit(form);
  return screen.findByTestId("diet-check-lunch");
}
const save = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Save this trip" }));
  await waitFor(() => expect(sent.at(-1)!.url).toBe("/api/v1/trips"));
  return sent.at(-1)!.body;
};

describe("the preview of a pasted plan", () => {
  it("warns, and saves the food needs and the mark with the trip", async () => {
    const check = await preview();
    expect(sent[0].body.dietaryPreferences).toEqual(["Vegan"]);
    expect(check).toHaveTextContent("Check: may not have vegan food");
    expect(screen.getAllByText(/^Check:/)).toHaveLength(1);
    const body = await save();
    expect(body.dietaryPreferences).toEqual(["Vegan"]);
    expect(body.itinerary[0].activities[1]).toMatchObject({
      title: "Lunch at Britto's",
      dietCheck: ["Vegan"],
    });
    expect(searches).toHaveLength(0);
  });

  it("searches only when asked, and swaps in the place they pick", async () => {
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Find vegan places nearby" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use Bean Me Up instead" }));
    expect(searches).toHaveLength(1);
    expect(searches[0].get("query")).toBe("vegan restaurants near Baga Beach, Goa");
    // The stop itself isn't offered as its own replacement.
    expect(screen.queryByText("Britto's")).toBeNull();
    expect(screen.queryByText(/^Check:/)).toBeNull();
    expect(screen.queryByText(/Costs about|crab/)).toBeNull();
    const stops = (await save()).itinerary[0].activities;
    expect(stops).toHaveLength(2);
    expect(stops[1]).toEqual({
      id: "lunch",
      time: "1:00 PM",
      title: "Lunch at Bean Me Up",
      placeName: "Bean Me Up",
      address: "Vagator, Goa",
      type: "restaurant",
      lat: 15.6,
      lon: 73.7,
    });
  });

  it("keeps the stop and drops the mark on It's fine", async () => {
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "It's fine" }));
    expect(screen.queryByText(/^Check:/)).toBeNull();
    const { dietCheck: _gone, ...rest } = lunch;
    expect((await save()).itinerary[0].activities[1]).toEqual(rest);
  });
});

describe("on the trip", () => {
  const show = (over = {}) =>
    render(
      <QueryClientProvider client={queryClient}>
        <ItineraryManager
          solo
          trip={
            { id: "t1", userId: "u1", destination: "Goa", days: 1, itinerary: days, ...over } as any
          }
        />
      </QueryClientProvider>,
    );

  it("replaces, or clears the mark, on the server", async () => {
    show();
    const check = within(screen.getByTestId("diet-check-lunch"));
    fireEvent.click(check.getByRole("button", { name: "It's fine" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ dayIndex: 0, data: { dietCheck: [] } });
    const find = await screen.findByRole("button", { name: "Find vegan places nearby" });
    await waitFor(() => expect(find).toBeEnabled());
    fireEvent.click(find);
    fireEvent.click(await screen.findByRole("button", { name: "Use Bean Me Up instead" }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body).toMatchObject({
      dayIndex: 0,
      replace: true,
      data: { title: "Lunch at Bean Me Up", address: "Vagator, Goa" },
    });
    expect(sent[1].body.data).not.toHaveProperty("cost");
  });

  it("says when the search fails or finds nothing, without calling anywhere vegan", async () => {
    show();
    found = () => HttpResponse.json({}, { status: 500 });
    const find = screen.getByRole("button", { name: "Find vegan places nearby" });
    fireEvent.click(find);
    await screen.findByText("The search didn't work. Try again in a moment.");
    found = () => HttpResponse.json({ items: [] });
    fireEvent.click(find);
    await screen.findByText(/Nothing came up nearby/);
    expect(screen.getByRole("button", { name: "It's fine" })).toBeEnabled();
  });

  it("shows someone who can't edit the warning only", () => {
    show({ userId: "someone", collaborators: [{ userId: "u1", role: "viewer" }] });
    expect(screen.getByText("Check: may not have vegan food")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Find vegan|It's fine/ })).toBeNull();
  });
});
