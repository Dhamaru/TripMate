import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "@/lib/queryClient";
import Packing from "@/pages/app/packing";
import { NotificationBell } from "@/components/NotificationBell";
import { browserName } from "@/pages/Sessions";
import { EmergencyServices } from "@/components/EmergencyServices";

vi.mock("@/hooks/useSocket", () => ({ useSocket: () => ({ current: null }) }));
vi.mock("@/hooks/usePresence", () => ({ usePresence: () => ({}) }));

let down = true;
beforeEach(() => {
  down = true;
  queryClient.clear();
  const answer = (json: any) => () =>
    down ? HttpResponse.json({ error: "x" }, { status: 500 }) : HttpResponse.json(json);
  server.use(
    http.get(
      "*/api/v1/packing-lists",
      answer([
        {
          id: "l1",
          name: "My list",
          season: "Summer",
          items: [{ name: "My own snorkel", category: "Misc", quantity: 1, packed: true }],
        },
      ]),
    ),
    http.get("*/api/v1/packing-lists/templates", () => HttpResponse.json([])),
    http.get("*/api/v1/trips", () => HttpResponse.json([])),
    http.get("*/api/v1/auth/user", () => HttpResponse.json({ id: "u1" })),
    http.get("*/api/v1/notifications", answer({ notifications: [], unreadCount: 0 })),
  );
});
afterEach(cleanup);
const show = (ui: JSX.Element) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

it("never passes the starter list off as yours when your list didn't load", async () => {
  show(<Packing />);
  const again = await screen.findByTestId("button-retry-packing", {}, { timeout: 8000 });
  expect(screen.queryByText(/of \d+ packed/)).toBeNull();
  expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
  down = false;
  fireEvent.click(again);
  await screen.findByText(/of \d+ packed/);
}, 15000);

it("says notifications didn't load instead of that there are none", async () => {
  show(<NotificationBell />);
  fireEvent.click(screen.getByRole("button", { name: /^Notifications/ }));
  await screen.findByText("Your notifications didn't load.", {}, { timeout: 8000 });
  down = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText(/^Nothing yet/);
}, 15000);

it.each([
  ["DEFAULT", "Emergency number"],
  ["IN", "Emergency number in India"],
])("names the country only when it's known: %s", async (countryCode, label) => {
  const sosNumbers = { police: "100", medical: "102", fire: "101", common: "119" };
  server.use(
    http.get("*/api/v1/emergency/:q", () =>
      HttpResponse.json({ services: [], sosNumbers, countryCode }),
    ),
  );
  show(<EmergencyServices location="Somewhere" />);
  await screen.findByText("Call 119");
  expect(screen.getByTestId("button-sos").firstElementChild).toHaveTextContent(
    new RegExp(`^${label}$`),
  );
});

it.each([
  ["Mozilla/5.0 (Windows NT 10.0) Chrome/147.0 Safari/537.36 Edg/147.0", "Edge on Windows"],
  ["Mozilla/5.0 (Linux; Android 15) Chrome/147.0 Mobile Safari/537.36", "Chrome on Android"],
  [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18 Safari/604",
    "Safari on iPhone",
  ],
  ["curl/8", ""],
])("names the browser in %s", (agent, name) => expect(browserName(agent)).toBe(name));
