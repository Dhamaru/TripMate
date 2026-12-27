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

it("lists every change of one request above a single pair of buttons", () => {
  const [m] = useAgentStore.getState().messages;
  const lines = ['Move "Lunch" from Day 1 to Day 2', 'Remove "Taxi"'];
  useAgentStore.setState({
    messages: [
      {
        ...m,
        pendingConfirmations: [
          { id: "p1", toolName: "x", summary: "Make these 2 changes to your Goa trip?", lines },
        ],
      },
    ],
  });
  render(<ChatMessageList />);
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(lines);
  expect(screen.getAllByRole("button", { name: "Confirm" })).toHaveLength(1);
});

it("undoes a saved change, or says why it can't", async () => {
  const saved = () =>
    useAgentStore.setState({
      pendingActionBusy: {},
      messages: [
        {
          id: "m1",
          role: "assistant",
          content: "Dinner is at 8 now.",
          timestamp: new Date().toISOString(),
          undo: { id: "u1", toolName: "x", summary: "Changed dinner: time from 7 to 8" },
        },
      ],
    });
  const undo = () => screen.queryByTestId("button-atlas-undo");
  saved();
  render(<ChatMessageList />);
  expect(screen.getByText("Changed dinner: time from 7 to 8")).toBeVisible();

  // No signal: the button stays for another try.
  vi.mocked(apiRequestJson).mockRejectedValueOnce(new Error("Failed to fetch"));
  fireEvent.click(undo()!);
  await screen.findByText(/didn't get through/);
  expect(undo()).toBeEnabled();

  vi.mocked(apiRequestJson).mockResolvedValueOnce({
    success: false,
    error: "It has been changed.",
  });
  fireEvent.click(undo()!);
  await screen.findByText(/It has been changed\./);
  expect(undo()).toBeNull();

  saved();
  vi.mocked(apiRequestJson).mockResolvedValueOnce({ success: true });
  fireEvent.click(await screen.findByTestId("button-atlas-undo"));
  await screen.findByText(/back the way it was/);
  expect(apiRequestJson).toHaveBeenLastCalledWith("POST", "/api/v1/agent/confirm-action", {
    pendingActionId: "u1",
  });
});
