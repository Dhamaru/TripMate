import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { shortPlace } from "@/components/EmergencyServices";
import { ImportPlanPreview } from "@/components/ImportPlanPreview";
import { Still } from "@/components/page/PageParts";
import { roadsFor } from "@/lib/darkRoads";
import { queryClient } from "@/lib/queryClient";
import HelpCenter from "@/pages/support/HelpCenter";
import NotFound from "@/pages/not-found";
import { useAuthStore } from "@/store";
import { tripStyleName } from "@shared/tripStyles";

vi.mock("@/components/layout/Layout", () => ({
  default: ({ children }: any) => <div data-testid="app-menu">{children}</div>,
}));

const page = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => queryClient.clear());
afterEach(() => {
  vi.useRealTimers();
  useAuthStore.setState({ isAuthenticated: false, user: null } as any);
});

it("a wait over ten seconds says so, and Retry asks again even when the first try hangs", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let tries = 0;
  function List() {
    const { data } = useQuery({
      queryKey: ["hangs"],
      queryFn: () => (++tries === 1 ? new Promise<string>(() => {}) : "Here it is"),
    });
    return data ? <p>{data}</p> : <Still small label="Getting it" />;
  }
  page(<List />);
  act(() => void vi.advanceTimersByTime(9_000));
  expect(screen.queryByTestId("still-late")).toBeNull();
  act(() => void vi.advanceTimersByTime(1_500));
  expect(screen.getByTestId("still-late")).toHaveTextContent("taking longer than usual");
  fireEvent.click(screen.getByTestId("button-still-retry"));
  await waitFor(() => expect(screen.getByText("Here it is")).toBeInTheDocument());
});

it("keeps the menu for people who are signed in, and only for them", async () => {
  const { unmount } = page(<HelpCenter />);
  expect(screen.queryByTestId("app-menu")).toBeNull();
  unmount();
  useAuthStore.setState({ isAuthenticated: true, user: { id: "a", isRoomGuest: true } } as any);
  const guest = page(<HelpCenter />);
  expect(screen.queryByTestId("app-menu")).toBeNull();
  guest.unmount();
  useAuthStore.setState({ isAuthenticated: true, user: { id: "a" } } as any);
  const help = page(<HelpCenter />);
  expect(await screen.findByTestId("app-menu")).toHaveTextContent("Help");
  help.unmount();
  page(<NotFound />);
  expect(await screen.findByTestId("app-menu")).toHaveTextContent("Wrong turn");
});

it("Help tells the truth about downloading maps", () => {
  page(<HelpCenter />);
  expect(document.body).not.toHaveTextContent(/paused/i);
  expect(document.body).toHaveTextContent("tap Download this area");
});

it("heads Emergency with the short name of the place", () => {
  const full = "Moghalrajpuram, Vijayawada, Vijayawada Urban, NTR, Andhra Pradesh, 520010, India";
  expect(shortPlace(full)).toBe("Moghalrajpuram");
  expect(shortPlace("12-3, 520010, Governorpet, India")).toBe("Governorpet");
  expect(shortPlace("東京都, 日本")).toBe("東京都");
  expect(shortPlace("Goa")).toBe("Goa");
});

it("has one name for each trip style, whatever was saved", () => {
  expect(tripStyleName({ travelStyle: "culinary" })).toBe("Food");
  expect(tripStyleName({ travelStyles: ["Relaxed", "culinary"] })).toBe("Relaxed and Food");
  for (const travelStyle of ["standard", "mid", "", undefined])
    expect(tripStyleName({ travelStyle })).toBe("Mixed");
  const plan = { destination: "Goa", days: 2, tripStyle: "mid", budgetBracket: "mid" };
  render(<ImportPlanPreview {...({ plan, money: String } as any)} />);
  expect(screen.getByText("Goa, 2 days, Mixed trip")).toBeInTheDocument();
});

it("draws roads dark under the dark filter, and puts their colours back", () => {
  const colours: Record<string, unknown> = {};
  const line = (id: string, from: string, color: string) => ({
    id,
    type: "line",
    "source-layer": from,
    paint: { "line-color": color },
  });
  const layers = [
    line("road_minor", "transportation", "#fff"),
    line("road_major_rail", "transportation", "#bbb"),
    line("waterway", "waterway", "#00f"),
  ];
  const view: any = {
    getStyle: () => ({ layers }),
    setPaintProperty: (id: string, _: string, c: unknown) => (colours[id] = c),
  };
  roadsFor(view, true);
  expect(Object.keys(colours)).toEqual(["road_minor"]);
  expect(colours.road_minor).not.toBe("#fff");
  roadsFor(view, false);
  expect(colours.road_minor).toBe("#fff");
});
