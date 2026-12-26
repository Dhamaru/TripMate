import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadArea, DownloadMap } from "@/components/maps/DownloadMap";
import { areaId, refreshMap, useSavedMaps, type SavedMap } from "@/lib/savedMaps";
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

  it("takes on a new time without another download", () => {
    const stops = [{ lat: 15.55, lon: 73.75, day: 1, name: "Baga beach" }];
    useSavedMaps.setState({ maps: [map({ stops })] });
    localStorage.setItem("tripmate-saved-maps", JSON.stringify([map({ stops })]));
    const later = { ...day, activities: [{ ...day.activities[0], time: "4:00 PM" }] };
    render(<DownloadMap tripId="t1" name="Goa" itinerary={[later]} />);
    expect(useSavedMaps.getState().maps[0].days?.[0].stops[0].time).toBe("4:00 PM");
    expect(screen.queryByTestId("button-download-map")).not.toBeInTheDocument();
  });

  it("offers an update once the stops have changed", () => {
    useSavedMaps.setState({ maps: [map({})] });
    render(<DownloadMap tripId="t1" name="Goa" itinerary={[day]} />);
    expect(screen.getByText(/Your stops have changed since/)).toBeVisible();
    expect(screen.getByTestId("button-download-map")).toHaveTextContent("Update");
  });
});

describe("the offline block in Tools, Maps", () => {
  const panaji = { name: "Panaji", lat: 15.4989, lon: 73.8278 };

  it("says what to do before a search, and always links to saved maps", () => {
    render(<DownloadArea place={null} />);
    expect(screen.queryByTestId("button-download-area")).not.toBeInTheDocument();
    expect(screen.getByText(/Search for a place, then download/)).toBeVisible();
    expect(screen.getByTestId("link-saved-maps")).toHaveAttribute("href", "/app/maps/downloaded");
  });

  it("downloads the searched place the way a trip's map is downloaded", () => {
    const download = vi.fn().mockResolvedValue(true);
    useSavedMaps.setState({ download });
    render(<DownloadArea place={panaji} />);
    fireEvent.click(screen.getByTestId("button-download-area"));
    expect(download).toHaveBeenCalledWith({
      id: "place_15.499_73.828",
      name: "Panaji",
      stops: [{ ...panaji, day: 0 }],
      area: true,
    });
  });

  it("opens a place already saved instead of downloading it again", () => {
    useSavedMaps.setState({ maps: [map({ tripId: areaId(panaji), name: "Panaji", area: true })] });
    render(<DownloadArea place={panaji} />);
    expect(screen.queryByTestId("button-download-area")).not.toBeInTheDocument();
    expect(screen.getByText("Open")).toHaveAttribute(
      "href",
      "/app/maps/downloaded?trip=place_15.499_73.828",
    );
    expect(screen.getByTestId("link-saved-maps")).toHaveTextContent("Saved maps (1)");
  });

  it("updates a saved place without asking for a trip", async () => {
    const download = vi.fn().mockResolvedValue(true);
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    useSavedMaps.setState({ download });
    await refreshMap(map({ tripId: areaId(panaji), name: "Panaji", area: true }));
    expect(fetched).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(expect.objectContaining({ area: true }));
  });
});
