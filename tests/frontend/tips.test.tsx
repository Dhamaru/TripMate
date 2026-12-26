import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tips } from "@/components/trip/Tips";
import { readSwap, readTip, tipGroup } from "@/lib/tips";
import { apiRequest } from "@/lib/queryClient";
import { useAuthStore } from "@/store";

vi.mock("@/lib/queryClient", async (original) => ({
  ...(await original<object>()),
  apiRequest: vi.fn(async () => new Response("{}", { status: 201 })),
}));
afterEach(cleanup);

describe("reading a tip", () => {
  it("splits it into an action, one line of why, and the price", () => {
    expect(
      readTip("**Book the Louvre online**: the queue is often an hour. Closed on Tuesdays. (€22)"),
    ).toMatchObject({
      action: "Book the Louvre online",
      why: "The queue is often an hour.",
      more: "Closed on Tuesdays.",
      price: "€22",
    });
    expect(
      readTip("Eat lunch at a bakery because set menus cost ₹900 to ₹1,200 per person."),
    ).toEqual(
      expect.objectContaining({
        action: "Eat lunch at a bakery",
        why: "Because set menus cost ₹900 to ₹1,200 per person.",
        price: "₹900 to ₹1,200 per person",
      }),
    );
  });

  it("keeps odd ones whole and doesn't call a saving a price", () => {
    expect(readTip("Learn to say bonjour")).toMatchObject({
      action: "Learn to say bonjour",
      why: "",
      price: "",
    });
    expect(readTip("Walk between sights to save ₹500 a day").price).toBe("");
    expect(readTip("Carry cash because some shops refuse cards under €10").price).toBe("");
    expect(readTip("").action).toBe("");
  });

  it("groups by what it's about", () => {
    expect(tipGroup("Take the metro from the airport")).toBe("Getting around");
    expect(tipGroup("Eat lunch at a bakery")).toBe("Food");
    expect(tipGroup("See the museum at sunset")).toBe("Sights");
    expect(tipGroup("Bargain for souvenirs at the stalls")).toBe("Shopping");
    expect(tipGroup("Carry cash, ATMs charge fees")).toBe("Money");
    expect(tipGroup("Learn to say bonjour")).toBe("More");
  });

  it("finds both halves of a swap, and never makes one up", () => {
    expect(readSwap("Instead of a taxi, take the airport bus.")).toEqual({
      instead: "A taxi",
      try: "Take the airport bus.",
    });
    expect(readSwap("Eat at the market instead of a hotel restaurant (about ₹300).")).toEqual({
      instead: "A hotel restaurant",
      try: "Eat at the market (about ₹300).",
    });
    expect(readSwap("Stay near the station.")).toEqual({
      instead: "",
      try: "Stay near the station.",
    });
  });
});

describe("Tips", () => {
  const food = ["Eat early", "Eat late", "Eat bread", "Eat soup"];
  const show = () =>
    render(
      <Tips
        tripId="t1"
        destination="Paris"
        tips={{
          hacks: food,
          economicalAlternatives: ["Instead of a taxi, take the bus"],
          fetchedAt: "2026-12-26T06:00:00Z",
        }}
      />,
    );

  it("shows three, then all, and says who wrote them", () => {
    show();
    const group = within(screen.getByTestId("tips-food"));
    expect(group.getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(screen.getByTestId("tips-all-food"));
    expect(group.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByTestId("tips-by")).toHaveTextContent(
      "Written by AI, fetched 26 December 2026.",
    );
    expect(screen.getByText("Instead of")).toBeInTheDocument();
  });

  it("reports the exact tip", async () => {
    useAuthStore.setState({ user: { id: "u1", email: "a@b.co" } as any });
    show();
    fireEvent.click(screen.getAllByTestId("tip-report")[0]);
    await waitFor(() => expect(screen.getByText("Reported. Thank you.")).toBeInTheDocument());
    expect(apiRequest).toHaveBeenCalledWith(
      "POST",
      "/api/v1/feedback",
      expect.objectContaining({ description: "Eat early", tripId: "t1" }),
    );
  });

  it("sends a guest to the feedback page, where they can add an address", () => {
    useAuthStore.setState({ user: { id: "g", isGuest: true, email: "x@guest" } as any });
    show();
    expect(screen.getAllByRole("link", { name: "Report wrong tip" })[0]).toHaveAttribute(
      "href",
      "/app/feedback",
    );
  });
});
