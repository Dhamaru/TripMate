import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/hooks/usePlaceSuggestions", () => ({
  usePlaceSuggestions: () => ({ suggestions: [], isLoading: false }),
  useTripDestinationCoords: () => undefined,
}));
import { ActivityFormDialog } from "@/components/itinerary/ActivityFormDialog";

afterEach(cleanup);
const open = (onSave: () => Promise<void>, onOpenChange = vi.fn()) => {
  render(
    <ActivityFormDialog
      open
      onOpenChange={onOpenChange}
      dayIndex={0}
      defaultTime="09:00 AM"
      onSave={onSave}
      destination="Goa"
    />,
  );
  fireEvent.change(screen.getByLabelText("What are you doing?"), {
    target: { value: "Sunset at the fort" },
  });
  return onOpenChange;
};

it("stays open with what you typed when a stop didn't save", async () => {
  const onSave = vi.fn().mockRejectedValueOnce(new Error("no signal")).mockResolvedValue(undefined);
  const close = open(onSave);
  fireEvent.click(screen.getByRole("button", { name: "Add stop" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Add stop" })).toBeEnabled());
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText("What are you doing?")).toHaveValue("Sunset at the fort");
  fireEvent.click(screen.getByRole("button", { name: "Add stop" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
});

it("won't take minutes or money below nothing", () => {
  open(vi.fn());
  for (const [label, value] of [
    ["Minutes", "-10"],
    [/^Cost/, "-5"],
    [/^Entry fee/, "-5"],
  ] as const) {
    const box = screen.getByLabelText(label) as HTMLInputElement;
    fireEvent.change(box, { target: { value } });
    expect(box.checkValidity()).toBe(false);
  }
});

it("keeps a stop without a time that way, and can send it to another day", async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(
    <ActivityFormDialog
      open
      onOpenChange={vi.fn()}
      dayIndex={0}
      dayCount={3}
      activity={{ id: "x", title: "Stroll", latitude: 15.5, longitude: 73.8 }}
      onSave={onSave}
      destination="Goa"
    />,
  );
  expect(screen.getByTestId("select-activity-day")).toHaveTextContent("Day 1");
  fireEvent.submit(document.querySelector("form")!);
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(onSave.mock.calls[0]).toEqual([
    expect.objectContaining({ title: "Stroll", time: "", lat: 15.5, lon: 73.8 }),
    0,
  ]);
});
