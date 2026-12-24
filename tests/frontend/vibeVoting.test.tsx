import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { VibeVoting } from "@/components/itinerary/VibeVoting";

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

describe("VibeVoting", () => {
  it("renders visible net vote count and highlights user's saved vote", () => {
    render(
      <VibeVoting
        tripId="t1"
        dayIndex={0}
        activityId="a1"
        initialVotes={3}
        initialMyVote={1}
      />,
    );

    expect(screen.getByTestId("vote-count-a1")).toHaveTextContent("3");
    expect(screen.getByRole("button", { name: "I'm in" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Skip" })).toHaveAttribute("aria-pressed", "false");
  });
});
