import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GuestRoomView } from "@/components/trip/GuestRoomView";
import { countVotes } from "@/lib/votes";
import { topThree } from "@/components/room/Overview";
import { crewNames, placeLine, sortByTime, tripDates } from "@/components/room/RoomParts";
import { destinationPhoto } from "@/lib/destinationPhoto";
import { useAuthStore } from "@/store";

const up = "High Vibe";
const down = "Low Vibe";

const trip: any = {
  id: "t1",
  destination: "Ziro Valley",
  days: 2,
  myRole: "viewer",
  itinerary: [
    {
      dayIndex: 0,
      day: 1,
      activities: [
        { id: "late", title: "Dinner", time: "01:00 PM", votes: 0, myVote: 0 },
        {
          id: "early",
          title: "Walk",
          time: "10:00 AM",
          votes: 1,
          vibeSignals: [up, up, down],
          myVote: 0,
        },
      ],
    },
  ],
};

let voteOk = true;
const votes: any[] = [];

function renderRoom(
  presence = [{ userId: "u9", userName: "Ananya Demo", lastSeen: 0 }],
  more: object = {},
) {
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    const path = String(url);
    if (path.includes("/itinerary/vote")) {
      votes.push(JSON.parse(init.body));
      return new Response("{}", { status: voteOk ? 200 : 500 });
    }
    if (path.includes("/collaborators")) {
      return new Response(
        JSON.stringify([
          { isSelf: true, userId: { id: "u1", firstName: "Priya" } },
          { isSelf: false, userId: { id: "u2", firstName: "Kabir" } },
        ]),
      );
    }
    return new Response("{}");
  }) as any;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <GuestRoomView trip={{ ...trip, ...more }} presenceMembers={presence} />
    </QueryClientProvider>,
  );
}

describe("guest room", () => {
  beforeEach(() => {
    voteOk = true;
    votes.length = 0;
    useAuthStore.setState({ user: { id: "u1", firstName: "Priya", isRoomGuest: true } as any });
  });

  it("shows the organiser's photo with its credit", () => {
    const imageUrl = "https://upload.wikimedia.org/wikipedia/commons/ziro.jpg";
    const imageCredit = { author: "Tana", license: "CC BY 4.0", sourceUrl: "https://x.in" };
    renderRoom([], { imageUrl, imageCredit });
    expect(document.querySelector(".hero-back img")).toHaveAttribute("src", imageUrl);
    // Under the name, and again where the page ends.
    expect(screen.getAllByText("Photo: Tana")).toHaveLength(1);
    const hero = document.querySelector(".hero-reveal")!;
    expect(hero).not.toHaveAttribute("data-scrolled");
    window.scrollY = 40;
    fireEvent.scroll(window);
    expect(hero).toHaveAttribute("data-scrolled");
    window.scrollY = 0;
  });

  it("shows no photo it can't credit", () => {
    renderRoom([], { imageUrl: "https://example.com/a.jpg" });
    expect(document.querySelector(".hero-back img")).toBeNull();
  });

  it("says they're a guest, by nickname, and never asks for an account to vote", () => {
    renderRoom();
    expect(screen.getByTestId("guest-note")).toHaveTextContent("You're here as a guest: Priya");
    expect(screen.getByTestId("vote-in-early")).toBeEnabled();
  });

  it("doesn't call a friend with an account a guest", () => {
    useAuthStore.setState({ user: { id: "u1", firstName: "Priya" } as any });
    renderRoom();
    expect(screen.queryByTestId("guest-note")).not.toBeInTheDocument();
  });

  it("names the crew, including a host who is only known from presence", async () => {
    renderRoom();
    expect(await screen.findByText("Kabir")).toBeInTheDocument();
    expect(screen.getByText("Ananya")).toBeInTheDocument();
    expect(screen.queryByText("Guest")).not.toBeInTheDocument();
  });

  it("names the organiser on a phone that has never seen them", async () => {
    trip.organiserName = "Zara";
    renderRoom([]);
    expect(await screen.findByText("Zara")).toBeInTheDocument();
    delete trip.organiserName;
  });

  it("shows who's in and who's skipping per spot, and the plan before top picks and who's in", () => {
    renderRoom();
    const row = screen.getByTestId("ticket-early");
    const seen = row.cloneNode(true) as HTMLElement;
    seen.querySelectorAll(".sr-only, .spot-time").forEach((el) => el.remove());
    expect(seen.textContent!.match(/\d+/g)).toEqual(["2", "1"]);

    const order = ["vote-progress", "ticket-early", "top-picks", "who-is-in"].map((id) =>
      screen.getByTestId(id),
    );
    order.slice(1).forEach((el, i) => {
      expect(order[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  it("orders spots by clock time and votes on the right one", async () => {
    renderRoom();
    const titles = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles).toEqual(["Walk", "Dinner"]);

    fireEvent.click(screen.getByTestId("vote-in-early"));
    expect(screen.getByTestId("vote-count-early")).toHaveTextContent("3 in1 skipping");
    expect(screen.getByTestId("vote-in-early")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("vote-progress")).toHaveTextContent("1 of 2 voted");
    await waitFor(() => expect(votes).toEqual([{ dayIndex: 0, activityId: "early", vote: 1 }]));
  });

  it("puts the vote back and says so when saving fails", async () => {
    voteOk = false;
    renderRoom();
    fireEvent.click(screen.getByTestId("vote-in-early"));
    expect(await screen.findByRole("alert")).toHaveTextContent("didn't save");
    expect(screen.getByTestId("vote-in-early")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("vote-count-early")).toHaveTextContent("2 in1 skipping");
  });

  it("ends on the last tap when someone changes their mind quickly", async () => {
    renderRoom();
    fireEvent.click(screen.getByTestId("vote-in-early"));
    fireEvent.click(screen.getByTestId("vote-skip-early"));
    await waitFor(() => expect(votes.at(-1)?.vote).toBe(-1));
    expect(screen.getByTestId("vote-count-early")).toHaveTextContent("2 in2 skipping");
  });
});

describe("guest room overview", () => {
  beforeEach(() => {
    voteOk = true;
    votes.length = 0;
    useAuthStore.setState({ user: { id: "u1", firstName: "Priya", isRoomGuest: true } as any });
  });

  it("says how many spots need your vote and jumps to the first one", () => {
    Element.prototype.scrollIntoView = vi.fn();
    renderRoom();
    expect(screen.getByRole("heading", { name: "2 spots need your vote" })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("vote-jump"));
    expect(screen.getByTestId("vote-in-early")).toHaveFocus();

    fireEvent.click(screen.getByTestId("vote-in-early"));
    fireEvent.click(screen.getByTestId("vote-jump"));
    expect(screen.getByTestId("vote-in-late")).toHaveFocus();

    fireEvent.click(screen.getByTestId("vote-skip-late"));
    expect(screen.queryByTestId("vote-jump")).not.toBeInTheDocument();
    expect(screen.getByTestId("vote-progress")).toHaveTextContent("All voted");
  });

  it("marks the next spot until you vote or move on, and says which it is", () => {
    Element.prototype.scrollIntoView = vi.fn();
    renderRoom();
    const early = screen.getByTestId("ticket-early");
    const late = screen.getByTestId("ticket-late");
    fireEvent.click(screen.getByTestId("vote-jump"));
    expect(early).toHaveClass("spot-lit");
    expect(screen.getByTestId("spot-announce")).toHaveTextContent("Day 1, Walk. Not voted yet");
    // Moving on without voting goes forward, then back round.
    fireEvent.click(screen.getByTestId("vote-jump"));
    expect(early).not.toHaveClass("spot-lit");
    expect(late).toHaveClass("spot-lit");
    fireEvent.click(screen.getByTestId("vote-in-late"));
    expect(late).not.toHaveClass("spot-lit");
    fireEvent.click(screen.getByTestId("vote-jump"));
    expect(early).toHaveClass("spot-lit");
  });

  it("marks a top pick the same way", () => {
    Element.prototype.scrollIntoView = vi.fn();
    renderRoom();
    fireEvent.click(screen.getByRole("link", { name: /Walk/ }));
    expect(screen.getByTestId("ticket-early")).toHaveClass("spot-lit");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  });

  it("doesn't repeat a spot's name as its place", () => {
    expect(placeLine({ title: "Mecca Masjid", placeName: " mecca masjid" })).toBe("");
    expect(placeLine({ title: "Dinner", placeName: "Anjuna" })).toBe("Anjuna");
    // The name already says where it is.
    expect(placeLine({ title: "Lunch at Britto’s", placeName: "Britto's" })).toBe("");
    expect(placeLine({ title: "Comfort stop", placeName: "Fort" })).toBe("Fort");
    expect(placeLine({ title: "चारमीनार की सैर", placeName: "चारमीनार" })).toBe("");
    expect(placeLine({ placeName: "Anjuna" })).toBe("");
  });

  it("tells two people with the same nickname apart", () => {
    expect(crewNames([{ name: "Sai" }, { name: "Dhruv" }, { name: "sai" }])).toEqual([
      "Sai",
      "Dhruv",
      "sai 2",
    ]);
  });

  it("shows how many are in on the row and in the top picks", () => {
    renderRoom();
    expect(screen.getByTestId("ticket-early")).toHaveTextContent("2 in1 skipping");
    fireEvent.click(screen.getByTestId("vote-in-early"));
    expect(screen.getByTestId("ticket-early")).toHaveTextContent("3 in1 skipping");
    expect(screen.getByTestId("top-picks")).toHaveTextContent("WalkDay 13 in");
    expect(screen.getByTestId("top-picks")).not.toHaveTextContent("Dinner");
  });

  it("counts spots per day", () => {
    renderRoom();
    expect(screen.getByRole("navigation", { name: "Days" })).toHaveTextContent("Day 12 spots");
  });

  it("only ranks spots people actually want, three at most", () => {
    const s = (id: string, score: number) => ({ id, title: id, day: 1, score });
    expect(topThree([s("a", 1), s("b", 0), s("c", 3), s("d", -2)]).map((x) => x.id)).toEqual([
      "c",
      "a",
    ]);
    expect(topThree([1, 2, 3, 4].map((n) => s(String(n), n)))).toHaveLength(3);
  });

  it("never shows a guest who voted, the budget or costs, even if the data had them", () => {
    const act = trip.itinerary[0].activities[0];
    Object.assign(trip, { budget: 98765 });
    Object.assign(act, { cost: 4321, userVotes: { "secret-voter": 1 }, notes: "secret-note" });
    const { container } = renderRoom();
    expect(container.innerHTML).not.toMatch(/98765|4321|secret-/);
    delete trip.budget;
    for (const k of ["cost", "userVotes", "notes"]) delete act[k];
  });
});

describe("guest room helpers", () => {
  it("counts your saved vote once", () => {
    const act = { votes: 1, vibeSignals: [up, up, down], myVote: 1 };
    expect(countVotes(act, 1)).toMatchObject({ othersIn: 1, othersSkip: 1 });
    expect(countVotes(act, 0)).toMatchObject({ othersIn: 1, othersSkip: 1 });
  });

  it("only shows the net score when a trip never stored the split", () => {
    expect(countVotes({ votes: 3, myVote: 0 }, 1)).toMatchObject({ split: false, net: 4 });
  });

  it("sorts AM and PM correctly and leaves untimed spots last", () => {
    const sorted = sortByTime([{ time: undefined }, { time: "01:00 PM" }, { time: "09:30 AM" }]);
    expect(sorted.map((a) => a.time)).toEqual(["09:30 AM", "01:00 PM", undefined]);
  });

  it("formats dates", () => {
    expect(tripDates(3, "2027-01-15", "2027-01-17")).toBe("15 to 17 January, 3 days");
    expect(tripDates(1)).toBe("1 day");
  });

  it("matches photos on whole words and always carries a credit", () => {
    expect(destinationPhoto("Goa, India")?.author).toBeTruthy();
    expect(destinationPhoto("Goa, India")?.licenseUrl).toMatch(/^https:/);
    expect(destinationPhoto("Goalpara")).toBeNull();
    expect(destinationPhoto("Ziro Valley")).toBeNull();
  });
});
