import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadMap } from "@/components/maps/DownloadMap";
import { useSavedMaps, type SavedMap } from "@/lib/savedMaps";
import DownloadedMaps from "@/pages/DownloadedMaps";
import { useAuthStore } from "@/store/authStore";

const map = (over: Partial<SavedMap>): SavedMap => ({
  tripId: "t1",
  userId: "u1",
  name: "Goa",
  cache: "saved-map-t1-1",
  bytes: 5 * 1024 * 1024,
  savedAt: new Date(2026, 11, 26).getTime(),
  stops: [],
  ...over,
});
const day = { day: 1, activities: [{ title: "Baga beach", lat: 15.55, lon: 73.75 }] };

beforeEach(() => {
  vi.stubGlobal("caches", { delete: vi.fn().mockResolvedValue(true) });
  useAuthStore.setState({ user: { id: "u1" } as any });
  useSavedMaps.setState({ maps: [], busy: null });
  localStorage.clear();
});

describe("Downloaded maps", () => {
  it("shows size and date, and never another account's maps", () => {
    useSavedMaps.setState({ maps: [map({}), map({ tripId: "t2", userId: "u2", name: "Leh" })] });
    render(<DownloadedMaps />);
    expect(screen.getByTestId("saved-map-t1")).toHaveTextContent("Saved 26 December 2026, 5");
    expect(screen.queryByText("Leh")).not.toBeInTheDocument();
    expect(screen.getByText(/Directions, traffic and search need a connection/)).toBeVisible();
  });

  it("can't update with no connection, but can still open and delete", () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    useSavedMaps.setState({ maps: [map({})] });
    render(<DownloadedMaps />);
    expect(screen.getByTestId("button-update-map-t1")).toBeDisabled();
    expect(screen.getByTestId("button-open-map-t1")).toHaveAttribute(
      "href",
      "/app/maps/downloaded?trip=t1",
    );
    expect(screen.getByTestId("button-delete-map-t1")).toBeEnabled();
    online.mockRestore();
  });
});

describe("the download card on a trip", () => {
  it("asks for a stop with a location first", () => {
    render(<DownloadMap tripId="t1" name="Goa" itinerary={[]} />);
    expect(screen.queryByTestId("button-download-map")).not.toBeInTheDocument();
    expect(screen.getByText(/Add a stop that has a location/)).toBeVisible();
  });

  it("shows progress with a way out", () => {
    const cancel = vi.fn();
    useSavedMaps.setState({ busy: { tripId: "t1", done: 1, total: 4, bytes: 2048 }, cancel });
    render(<DownloadMap tripId="t1" name="Goa" itinerary={[day]} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    fireEvent.click(screen.getByTestId("button-cancel-map"));
    expect(cancel).toHaveBeenCalled();
  });

  it("offers an update once the stops have changed", () => {
    useSavedMaps.setState({ maps: [map({})] });
    render(<DownloadMap tripId="t1" name="Goa" itinerary={[day]} />);
    expect(screen.getByText(/Your stops have changed since/)).toBeVisible();
    expect(screen.getByTestId("button-download-map")).toHaveTextContent("Update");
  });
});
