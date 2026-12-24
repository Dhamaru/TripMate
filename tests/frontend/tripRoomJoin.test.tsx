import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TripRoomJoin from "@/pages/TripRoomJoin";

let mockToken = "tok123";
vi.mock("wouter", () => ({
  useParams: () => ({ inviteToken: mockToken }),
  useLocation: () => [`/join/${mockToken}`, vi.fn()],
  Link: ({ href, children, className }: any) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

function renderJoin(fetchMock: any) {
  globalThis.fetch = fetchMock;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TripRoomJoin />
    </QueryClientProvider>,
  );
}

describe("TripRoomJoin (/join/:inviteToken)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  it("renders loading state initially", () => {
    renderJoin(vi.fn(() => new Promise(() => {})));
    expect(screen.getByTestId("invite-loading")).toBeInTheDocument();
  });

  it("renders expired state on 410", async () => {
    renderJoin(
      vi.fn(async () => ({
        ok: false,
        status: 410,
        statusText: "Gone",
        text: async () => JSON.stringify({ error: "This invite link has expired" }),
      })),
    );
    expect(await screen.findByTestId("invite-expired")).toBeInTheDocument();
  });

  it("renders invalid state on 404", async () => {
    renderJoin(
      vi.fn(async () => ({
        ok: false,
        status: 404,
        statusText: "Not Found",
        text: async () => JSON.stringify({ error: "Invite link not found" }),
      })),
    );
    expect(await screen.findByTestId("invite-invalid")).toBeInTheDocument();
  });

  it("renders offline state when navigator.onLine is false", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    renderJoin(vi.fn());
    expect(await screen.findByTestId("invite-offline")).toBeInTheDocument();
  });

  it("shows a score per spot but nothing about your own votes before joining", async () => {
    renderJoin(
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          destination: "Ziro",
          days: 1,
          memberCount: 1,
          itinerary: [{ day: 1, activities: [{ id: "a1", title: "Walk", votes: 2 }] }],
        }),
      })),
    );
    expect((await screen.findByText("Walk")).closest("li")).toHaveTextContent("+2score");
    expect(document.body.textContent).not.toMatch(/your vote|\bvoted\b/i);
  });

  it("renders room preview when valid", async () => {
    renderJoin(
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          destination: "Goa",
          days: 3,
          groupSize: 4,
          travelStyle: "adventure",
          memberCount: 3,
          itinerary: [
            {
              day: 1,
              activities: [{ id: "a1", title: "Baga Beach", time: "10:00", votes: 2 }],
            },
          ],
        }),
      })),
    );
    expect(await screen.findByTestId("invite-preview")).toBeInTheDocument();
    expect(screen.getByText("Goa")).toBeInTheDocument();
    expect(screen.getByText("Baga Beach")).toBeInTheDocument();
  });
});
