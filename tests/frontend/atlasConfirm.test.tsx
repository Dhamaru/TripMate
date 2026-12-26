import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatMessageList } from "@/components/agent/ChatMessageList";
import { apiRequestJson } from "@/lib/queryClient";
import { useAgentStore } from "@/store/agentStore";

vi.mock("@/lib/queryClient", async (real) => ({
  ...(await real<object>()),
  apiRequestJson: vi.fn(),
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  useAgentStore.setState({
    pendingActionBusy: {},
    messages: [
      {
        id: "m1",
        role: "assistant",
        content: "Two changes.",
        timestamp: new Date().toISOString(),
        pendingConfirmations: [
          { id: "p1", toolName: "modify_itinerary", summary: "Move lunch?" },
          { id: "p2", toolName: "manage_expense", summary: "Change taxi?" },
        ],
      },
    ],
  });
});
afterEach(() => vi.mocked(apiRequestJson).mockReset());

it("shows each change with its own buttons, saves one at a time and keeps the other", async () => {
  let done!: (v: unknown) => void;
  vi.mocked(apiRequestJson).mockReturnValue(new Promise((r) => (done = r)));
  render(<ChatMessageList />);
  expect(screen.getByText("Move lunch?")).toBeVisible();
  const buttons = screen.getAllByRole("button", { name: "Confirm" });
  expect(buttons).toHaveLength(2);

  fireEvent.click(buttons[0]);
  expect(apiRequestJson).toHaveBeenCalledWith("POST", "/api/v1/agent/confirm-action", {
    pendingActionId: "p1",
  });
  // Saved together, the second edit would clash with the first and be lost.
  for (const b of screen.getAllByRole("button", { name: "Confirm" })) expect(b).toBeDisabled();

  done({ success: true, data: { message: "Moved." } });
  await waitFor(() => expect(screen.queryByText("Move lunch?")).not.toBeInTheDocument());
  expect(screen.getByText("Change taxi?")).toBeVisible();
  expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
});
