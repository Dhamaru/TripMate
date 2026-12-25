import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import { TripCard, nextStep, posterSize, type CardTrip } from "@/components/dashboard/TripCard";
import { useAuthStore } from "@/store";
import { Toaster } from "@/components/ui/toaster";

const trip: CardTrip = {
  id: "t1",
  userId: "u1",
  destination: "Goa, India",
  days: 3,
  groupSize: 4,
  collaborators: [],
};
const friends = [{ userId: "u2" }];
const show = (t: CardTrip = trip) =>
  render(
    <QueryClientProvider client={queryClient}>
      <TripCard trip={t} />
      <Toaster />
    </QueryClientProvider>,
  );
const openMenu = () =>
  fireEvent.keyDown(screen.getByRole("button", { name: "More for Goa" }), { key: "Enter" });

beforeEach(() => useAuthStore.setState({ user: { id: "u1" } as any }));
afterEach(cleanup);

describe("the next step on a trip", () => {
  const now = new Date("2026-12-25T10:00:00Z");
  it.each<[string, Partial<CardTrip>, boolean, string]>([
    ["nobody else is on it", {}, true, "Invite friends"],
    ["friends are on it but there are no dates", { collaborators: friends }, true, "Add dates"],
    ["one person going alone", { groupSize: 1 }, true, "Add dates"],
    ["dates and friends", { collaborators: friends, startDate: "2027-01-05" }, true, "Open plan"],
    ["it's someone else's trip", {}, false, "Open plan"],
    ["it's over", { startDate: "2026-12-01", endDate: "2026-12-04" }, true, "Open plan"],
    ["today is the last day", { endDate: "2026-12-25" }, true, "Invite friends"],
  ])("%s", (_name, change, owner, label) => {
    expect(nextStep({ ...trip, ...change }, owner, now).label).toBe(label);
  });
});

describe("trip card", () => {
  it("shows the photo with its credit, the place and one next step", () => {
    show();
    expect(screen.getByRole("img")).toBeTruthy();
    expect(screen.getByText(/^Photo: /)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Goa" })).toBeTruthy();
    expect(screen.getByTestId("trip-next-step").getAttribute("href")).toBe(
      "/app/trips/t1?invite=1",
    );
  });

  it("fills the card with the place's name when there's no photo", () => {
    show({ ...trip, destination: "Hampi, India" });
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText(/^Photo: /)).toBeNull();
    expect(screen.getByRole("heading", { name: "Hampi" }).closest(".poster")).toBeTruthy();
    expect(posterSize("Oia")).toBe(50);
    expect(posterSize("Thiruvananthapuram") * 18).toBeCloseTo(300); // one long word: the full width
    expect(posterSize("New York")).toBe(37.5); // bigger on one line than on two
    expect(posterSize("Andaman and Nicobar Islands")).toBe(20); // two lines
  });

  it("only offers delete to the owner", () => {
    show({ ...trip, userId: "someone" });
    expect(screen.queryByRole("button", { name: /More for/ })).toBeNull();
  });

  it("asks before deleting, and says when it didn't work", async () => {
    let calls = 0;
    server.use(
      http.delete("*/api/v1/trips/t1", () => {
        calls++;
        return HttpResponse.json({ error: "no" }, { status: 500 });
      }),
    );
    show();
    openMenu();
    fireEvent.click(await screen.findByText("Delete trip"));
    await screen.findByText("Delete your Goa trip?");
    fireEvent.click(screen.getByText("Keep it"));
    expect(calls).toBe(0);
    openMenu();
    fireEvent.click(await screen.findByText("Delete trip"));
    fireEvent.click(await screen.findByTestId("button-confirm-delete"));
    await screen.findByText("That trip wasn't deleted");
    expect(calls).toBe(1);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Goa" })).toBeTruthy());
  });
});
