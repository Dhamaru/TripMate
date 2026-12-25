import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "@/store";
import TripRoomJoin from "@/pages/TripRoomJoin";

const navigate = vi.fn();
const mockToken = "tok123";
vi.mock("wouter", () => ({
  useParams: () => ({ inviteToken: mockToken }),
  useLocation: () => [`/join/${mockToken}`, navigate],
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

  it("takes someone already on the trip straight in when the link has expired", async () => {
    useAuthStore.setState({ isAuthenticated: true, user: { id: "u1", firstName: "Priya" } as any });
    renderJoin(
      vi.fn(async (_url: any, init: any) => {
        return init?.method === "POST"
          ? new Response(JSON.stringify({ tripId: "t9" }))
          : new Response(JSON.stringify({ error: "expired" }), { status: 410 });
      }),
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/app/trips/t9", { replace: true }));
    useAuthStore.setState({ isAuthenticated: false, user: null });
  });

  it("takes a returning guest straight to their room, without joining again", async () => {
    useAuthStore.setState({ isAuthenticated: true, user: { id: "g1", firstName: "Ravi" } as any });
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ destination: "Goa", memberNames: ["Asha", "Ravi"], tripId: "t9" }),
        ),
    );
    renderJoin(fetchMock);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/app/trips/t9", { replace: true }));
    expect(screen.queryByText("Join and vote")).not.toBeInTheDocument();
    expect(screen.queryByText("You")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    useAuthStore.setState({ isAuthenticated: false, user: null });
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

  it("shows who's in per spot but nothing about your own votes before joining", async () => {
    renderJoin(
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          destination: "Ziro",
          days: 1,
          memberCount: 1,
          itinerary: [
            {
              day: 1,
              activities: [
                { id: "a1", title: "Walk", votes: 2, vibeSignals: ["High Vibe", "High Vibe"] },
              ],
            },
          ],
        }),
      })),
    );
    expect((await screen.findByText("Walk")).closest("li")).toHaveTextContent("2 in");
    expect(document.body.textContent).not.toMatch(/your vote|\bvoted\b/i);
  });

  it("shows a Wikipedia trip photo with its credit", async () => {
    renderJoin(
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          destination: "Oslo, Norway",
          imageUrl: "https://upload.wikimedia.org/oslo.jpg",
          imageCredit: {
            author: "Tana",
            license: "CC BY-SA 4.0",
            sourceUrl: "https://commons.wikimedia.org/wiki/File:Oslo.jpg",
          },
          days: 3,
          groupSize: 4,
          travelStyle: "standard",
          memberCount: 1,
        }),
      })),
    );
    expect(await screen.findByText("Photo: Tana")).toBeInTheDocument();
    expect(document.querySelector(".hero-back img")).toHaveAttribute(
      "src",
      "https://upload.wikimedia.org/oslo.jpg",
    );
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
