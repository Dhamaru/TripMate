import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GuestRoomView } from "@/components/trip/GuestRoomView";
import { Skipped, Voting } from "@/components/room/Voting";
import { groupMessage } from "@/components/room/TripOn";
import { ItineraryManager } from "@/components/itinerary/ItineraryManager";
import { useAuthStore } from "@/store";

const stop = (id: string, x = {}) => ({ id, title: id, time: "10:00", votes: 0, myVote: 0, ...x });
const base: any = {
  id: "t1",
  destination: "Goa, India",
  days: 2,
  startDate: "2027-01-15",
  endDate: "2027-01-16",
  organiserName: "Asha",
  itinerary: [
    { dayIndex: 0, day: 1, activities: [stop("fort", { myVote: 1, votes: 1 }), stop("beach")] },
    { dayIndex: 1, day: 2, activities: [stop("museum")] },
  ],
};
const people = [
  { id: "me", name: "Priya" },
  { id: "u2", name: "Kabir", out: true },
  { id: "u3", name: "Diya" },
];
const soon = new Date(Date.now() + 86_400_000).toISOString();
const past = new Date(Date.now() - 86_400_000).toISOString();
const closed = (over = {}) => ({
  closesAt: past,
  closedAt: past,
  toDecide: [],
  skipped: [],
  on: false,
  ...over,
});
const sent: any[] = [];

beforeEach(() => {
  sent.length = 0;
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has none
  localStorage.clear();
  window.history.replaceState(null, "", "/app/trips/t1");
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    const path = String(url);
    if (init?.method && init.method !== "GET")
      sent.push([init.method, path.split("/t1")[1], JSON.parse(init.body || "{}")]);
    return new Response(path.includes("collaborators") ? "[]" : JSON.stringify(base));
  }) as any;
  useAuthStore.setState({ user: { id: "u1", firstName: "Priya", isRoomGuest: true } as any });
});

const room = (over = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GuestRoomView trip={{ ...base, ...over }} presenceMembers={[]} />
    </QueryClientProvider>,
  );

describe("a friend who just joined", () => {
  it("lands on the first stop they haven't voted on, with progress and the next one", async () => {
    window.history.replaceState(null, "", "/app/trips/t1?vote=first");
    room();
    const at = await screen.findByTestId("spot-progress");
    expect(screen.getByTestId("ticket-beach")).toContainElement(at);
    expect(at).toHaveTextContent("1 of 3 voted");
    expect(screen.getByTestId("vote-in-beach")).toHaveFocus();
    expect(window.location.search).toBe("");
    fireEvent.click(screen.getByTestId("vote-in-beach"));
    expect(screen.getByTestId("spot-progress")).toHaveTextContent("2 of 3 voted");
    fireEvent.click(screen.getByTestId("button-next-stop"));
    expect(screen.getByTestId("ticket-museum")).toContainElement(
      screen.getByTestId("spot-progress"),
    );
  });

  it("changes nothing on an ordinary visit to a trip without a deadline", async () => {
    room();
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByTestId("spot-progress")).toBeNull();
    expect(screen.queryByTestId("voting")).toBeNull();
    expect(screen.queryByTestId("skipped")).toBeNull();
    expect(screen.getByTestId("vote-in-beach")).toBeEnabled();
  });
});

describe("once voting closes", () => {
  it("shows friends the time, then takes the buttons away and says who settles ties", () => {
    const { unmount } = room({ voting: { closesAt: soon, toDecide: [], skipped: [], on: false } });
    expect(screen.getByTestId("voting-closes")).toHaveTextContent(/\d/);
    expect(screen.queryByTestId("button-voting")).toBeNull();
    unmount();
    room({
      voting: closed({
        toDecide: ["beach"],
        skipped: [{ dayIndex: 0, activity: stop("mall", { votes: -1 }) }],
      }),
    });
    expect(screen.queryByTestId("vote-in-beach")).toBeNull();
    expect(screen.getByTestId("voting")).toHaveTextContent("Asha is settling 1 stop");
    expect(screen.queryByTestId("to-decide")).toBeNull();
    expect(screen.queryByTestId("trip-on")).toBeNull();
    expect(within(screen.getByTestId("skipped")).getByText("mall")).toBeInTheDocument();
    expect(screen.queryByTestId("put-back-mall")).toBeNull();
  });

  it("takes the buttons off the organiser's own plan too", () => {
    const show = (voting?: any) =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <ItineraryManager trip={{ ...base, userId: "u1", voting }} />
        </QueryClientProvider>,
      );
    const open = show();
    expect(screen.getByTestId("vote-in-beach")).toBeInTheDocument();
    open.unmount();
    show(closed());
    expect(screen.queryByTestId("vote-in-beach")).toBeNull();
    expect(screen.getByTestId("vote-count-beach")).toBeInTheDocument();
    expect(screen.getByTestId("button-spot-tools-beach")).toBeInTheDocument();
  });

  it("lets the organiser set, close and reopen, and settle a tie", async () => {
    const show = (voting?: any) =>
      render(<Voting trip={{ ...base, voting }} isOwner people={people} />);
    let page = show();
    fireEvent.click(screen.getByText("Set when voting closes"));
    fireEvent.change(screen.getByTestId("input-voting-closes"), {
      target: { value: "2020-01-01T10:00" },
    });
    fireEvent.click(screen.getByTestId("button-save-deadline"));
    expect(screen.getByRole("alert")).toHaveTextContent("hasn't passed");
    expect(sent).toEqual([]);
    fireEvent.change(screen.getByTestId("input-voting-closes"), {
      target: { value: "2090-01-01T10:00" },
    });
    fireEvent.click(screen.getByTestId("button-save-deadline"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual([
      "PUT",
      "/voting",
      { closesAt: new Date("2090-01-01T10:00").toISOString() },
    ]);
    page.unmount();
    page = show({ closesAt: soon, toDecide: [], skipped: [], on: false });
    fireEvent.click(screen.getByText("Change or close"));
    fireEvent.click(screen.getByTestId("button-close-now"));
    await waitFor(() => expect(sent.at(-1)[1]).toBe("/voting/close"));
    page.unmount();
    show(closed({ toDecide: ["beach"] }));
    expect(screen.getByText("Reopen voting")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("decide-skip-beach"));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual(["POST", "/voting/decide", { activityId: "beach", keep: false }]),
    );
  });

  it("puts a skipped stop back for the organiser", async () => {
    const skipped = [{ dayIndex: 0, activity: stop("mall") }];
    render(<Skipped trip={{ ...base, voting: closed({ skipped }) }} isOwner />);
    fireEvent.click(screen.getByTestId("put-back-mall"));
    await waitFor(() => expect(sent.at(-1)[2]).toEqual({ activityId: "mall", keep: true }));
  });
});

describe("trip is on", () => {
  const each = { amount: 9250, currency: "INR", people: 2, note: "Hotel isn't included" };

  it("says who's coming and the estimate, and sends no names, prices or invite", async () => {
    const share = vi.fn(async (_: any) => {});
    Object.assign(navigator, { share });
    render(
      <Voting
        trip={{ ...base, inviteToken: "secret", voting: closed({ on: true, each }) }}
        people={people}
      />,
    );
    expect(screen.getByTestId("trip-on")).toHaveTextContent("2 coming");
    expect(screen.getByTestId("whos-coming")).not.toHaveTextContent("Kabir");
    expect(screen.getByTestId("cost-each")).toHaveTextContent("About ₹9,250");
    expect(screen.getByTestId("cost-each")).toHaveTextContent("Hotel isn't included.");
    fireEvent.click(screen.getByTestId("button-send-group"));
    const said = JSON.stringify(share.mock.calls[0][0]);
    expect(said).toContain("Our trip to Goa is on: 15 to 16 January, 2 days. 3 stops");
    expect(said).not.toMatch(/Priya|Diya|Kabir|Asha|9,?250|secret|join|fort|beach|museum/);
    delete (navigator as any).share;
  });

  it("doesn't invent a price", () => {
    render(<Voting trip={{ ...base, voting: closed({ on: true, each: null }) }} people={people} />);
    expect(screen.getByTestId("cost-each")).toHaveTextContent("Not priced yet");
    expect(groupMessage(base, 1)).toContain("1 stop made");
  });

  it("folds the map once, and never with reduced motion", () => {
    let look: any;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(f: any) {
          look = f;
        }
        observe() {}
        disconnect() {}
      },
    );
    const show = () =>
      render(<Voting trip={{ ...base, voting: closed({ on: true }) }} people={people} />);
    const media = vi.fn(() => ({ matches: true }));
    vi.stubGlobal("matchMedia", media);
    let page = show();
    expect(look).toBeUndefined();
    page.unmount();
    media.mockReturnValue({ matches: false });
    page = show();
    fireEvent.scroll(window);
    look([{ isIntersecting: true }]);
    return waitFor(() => expect(screen.getByTestId("folding-map")).toBeInTheDocument()).then(() => {
      // The words and the button are there all along.
      expect(screen.getByText("Trip is on")).toBeInTheDocument();
      page.unmount();
      look = undefined;
      show();
      expect(look).toBeUndefined();
      vi.unstubAllGlobals();
    });
  });
});
