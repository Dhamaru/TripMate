import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { CollaboratorManager } from "@/components/collaboration/CollaboratorManager";
import { GuestRoomView } from "@/components/trip/GuestRoomView";
import { queryClient } from "@/lib/queryClient";
import { everyoneVoted, stillIn } from "@/lib/votes";
import { useAuthStore } from "@/store";

const calls: string[] = [];
let ok = true;
let members: any[] = [];

const trip = (out: boolean): any => ({
  id: "t1",
  destination: "Goa",
  days: 1,
  myRole: "viewer",
  organiserName: "Asha",
  collaborators: [{ isSelf: true, userId: "u1", ...(out ? { out } : {}) }],
  itinerary: [
    {
      dayIndex: 0,
      day: 1,
      activities: [{ id: "a1", title: "Fort", votes: 1, vibeSignals: ["High Vibe"], myVote: 0 }],
    },
  ],
});

function setup(ui: any) {
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      calls.push(`${method} ${url} ${init?.body ?? ""}`.trim());
      return new Response("{}", { status: ok ? 200 : 500 });
    }
    if (String(url).endsWith("/collaborators")) return new Response(JSON.stringify(members));
    return new Response("{}", { status: 404 });
  }) as any;
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}
const room = (out: boolean) => {
  members = [
    { isSelf: true, out, userId: { id: "u1", firstName: "Ravi" } },
    { isSelf: false, userId: { id: "u2", firstName: "Meera" } },
  ];
  setup(<GuestRoomView trip={trip(out)} presenceMembers={[]} />);
};

beforeEach(() => {
  calls.length = 0;
  ok = true;
  queryClient.clear();
  window.history.replaceState(null, "", "/app/trips/t1");
  useAuthStore.setState({ user: { id: "u1", firstName: "Ravi", isRoomGuest: true } as any });
});

describe("dropping out, as a friend", () => {
  it("says they can't make it with one tap", async () => {
    room(false);
    fireEvent.click(screen.getByTestId("button-my-status"));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatch(/^PUT .*\/trips\/t1\/collaborators\/me\/out \{"out":true\}/);
  });

  it("stops voting while they're out, and shows who's going", async () => {
    room(true);
    expect(await screen.findByText("2 going, 1 out")).toBeInTheDocument();
    expect(screen.getByTestId("vote-in-a1")).toBeDisabled();
    expect(screen.getByTestId("vote-skip-a1")).toBeDisabled();
    expect(screen.queryByTestId("vote-jump")).not.toBeInTheDocument();
    expect(screen.getByTestId("out-note")).toHaveTextContent("Your votes are kept");
    expect(screen.getByTestId("button-my-status")).toHaveTextContent("I'm back");
    fireEvent.click(screen.getByTestId("button-im-back"));
    await waitFor(() => expect(calls[0]).toMatch(/\/me\/out \{"out":false\}/));
  });

  it("leaves only after a confirmation, then goes to the guest's own start page", async () => {
    room(false);
    fireEvent.click(screen.getByTestId("button-leave-trip"));
    expect(calls).toEqual([]);
    const box = screen.getByTestId("leave-trip");
    expect(box).toHaveTextContent("your votes come off");
    fireEvent.click(within(box).getByRole("button", { name: "Stay" }));
    expect(screen.queryByTestId("leave-trip")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-leave-trip"));
    fireEvent.click(screen.getByRole("button", { name: "Leave trip" }));
    await waitFor(() => expect(calls[0]).toMatch(/^DELETE .*\/collaborators\/me/));
    await waitFor(() => expect(window.location.pathname).toBe("/app/home"));
  });

  it("says so when it didn't save", async () => {
    ok = false;
    room(false);
    fireEvent.click(screen.getByTestId("button-my-status"));
    expect(await screen.findByRole("alert")).toHaveTextContent("didn't save");
    expect(screen.getByTestId("button-my-status")).toBeEnabled();
  });
});

describe("small moments", () => {
  const show = (mate: object = {}, spot: object = {}) => {
    const t = trip(false);
    t.collaborators.push({ userId: "u2", ...mate });
    Object.assign(t.itinerary[0].activities[0], spot);
    members = [
      { isSelf: true, userId: { id: "u1", firstName: "Ravi" } },
      { isSelf: false, userId: { id: "u2", firstName: "Meera" }, ...mate },
      { isSelf: false, userId: { id: "u3", firstName: "Zoya" } },
    ];
    setup(<GuestRoomView trip={t} presenceMembers={[]} />);
  };
  const two = { votes: 2, vibeSignals: ["High Vibe", "High Vibe"] };

  it("keeps the seat of someone who can't make it where it was", async () => {
    show({ out: true });
    await screen.findByText("Zoya");
    const seats = [...document.querySelectorAll(".crew li")];
    expect(seats.map((s) => s.className)).toEqual(["", "", "crew-out", ""]);
    expect(seats[2]).toHaveTextContent("MeeraOut");
  });

  it("lands the dot once, when the last person's vote is saved", async () => {
    show({}, two);
    expect(screen.queryByTestId("spot-all-voted")).toBeNull();
    fireEvent.click(screen.getByTestId("vote-in-a1"));
    // Not on the tap: only once it's saved.
    expect(screen.queryByTestId("spot-all-voted")).toBeNull();
    const dot = await screen.findByTestId("spot-all-voted");
    expect(dot).toHaveClass("all-voted-now");
    fireEvent.animationEnd(dot);
    expect(dot).not.toHaveClass("all-voted-now");
    // Changing a vote and voting again doesn't play it a second time.
    fireEvent.click(screen.getByTestId("vote-in-a1"));
    await waitFor(() => expect(screen.queryByTestId("spot-all-voted")).toBeNull());
    fireEvent.click(screen.getByTestId("vote-in-a1"));
    expect(await screen.findByTestId("spot-all-voted")).not.toHaveClass("all-voted-now");
  });

  it("is simply there after a reload", () => {
    show({}, { votes: 3, vibeSignals: [...two.vibeSignals, "High Vibe"], myVote: 1 });
    expect(screen.getByTestId("spot-all-voted")).not.toHaveClass("all-voted-now");
  });

  it("claims nothing when the vote didn't save", async () => {
    show({}, two);
    ok = false;
    fireEvent.click(screen.getByTestId("vote-in-a1"));
    await screen.findByText(/didn't save/);
    expect(screen.queryByTestId("spot-all-voted")).toBeNull();
  });
});

it("counts only people still going, and never guesses on older trips", () => {
  const crew = { collaborators: [{ userId: "a" }, { userId: "b", out: true }] };
  expect(stillIn(crew)).toBe(2);
  expect(stillIn({})).toBe(1);
  const both = { votes: 0, vibeSignals: ["High Vibe", "Low Vibe"], myVote: 1 };
  expect(everyoneVoted(both, 1, 1, 2)).toBe(true);
  expect(everyoneVoted(both, 1, 1, 3)).toBe(false);
  expect(everyoneVoted({ votes: 2 }, 0, 0, 2)).toBe(false);
  expect(everyoneVoted({ votes: 1, vibeSignals: ["High Vibe"], myVote: 1 }, 1, 1, 1)).toBe(false);
});

describe("dropping out, as the organiser", () => {
  beforeEach(() => useAuthStore.setState({ user: { id: "o1", firstName: "Asha" } as any }));

  it("marks someone out for them, and undoes it", async () => {
    members = [
      { role: "viewer", userId: { id: "g1", firstName: "Meera" } },
      { role: "viewer", out: true, userId: { id: "g2", firstName: "Kabir" } },
    ];
    setup(<CollaboratorManager tripId="t1" ownerId="o1" />);
    fireEvent.click(screen.getByTestId("button-trip-team"));
    fireEvent.click(await screen.findByRole("button", { name: "Mark Meera out" }));
    await waitFor(() => expect(calls[0]).toMatch(/\/collaborators\/g1\/out \{"out":true\}/));
    fireEvent.click(screen.getByRole("button", { name: "Mark Kabir as going" }));
    await waitFor(() => expect(calls[1]).toMatch(/\/collaborators\/g2\/out \{"out":false\}/));
    expect(screen.queryByTestId("button-my-status")).not.toBeInTheDocument();
  });
});
