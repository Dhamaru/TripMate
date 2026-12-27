import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "@/store";
import TripRoomJoin from "@/pages/TripRoomJoin";
import { EverybodysIn } from "@/components/room/EverybodysIn";
import { joinAfter, joinWaiting } from "@/lib/joinAfter";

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
    expect(screen.queryByTestId("button-join-room")).not.toBeInTheDocument();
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

describe("Everybody's in", () => {
  it.each<[number, number, boolean, string]>([
    [1, 3, false, "1 of 3 is in"],
    [3, 3, false, "3 of 3 are in"], // full, but the visitor isn't one of them
    [2, 3, true, "2 of 3 are in"],
    [3, 3, true, "Everybody's in"],
    [5, 3, false, "5 are in"],
    [5, 3, true, "Everybody's in"],
    [1, 1, false, "1 is in"], // no group size to count towards
    [2, 1, true, "2 are in"],
  ])("%i of %i, visitor in: %s, says %s", (joined, groupSize, youreIn, words) => {
    render(<EverybodysIn {...{ joined, groupSize, youreIn }} />);
    expect(screen.getByRole("status").textContent).toBe(words);
  });

  const join = (memberCount: number, groupSize: number) => {
    let answer: (ok: boolean) => void = () => {};
    const memberNames = Array(memberCount).fill("Asha");
    renderJoin(
      vi.fn(async (_url: any, init: any) =>
        init?.method === "POST"
          ? new Promise((done) => {
              answer = (ok) =>
                done(
                  ok
                    ? new Response(JSON.stringify({ tripId: "t9" }))
                    : new Response(JSON.stringify({ error: "x" }), { status: 500 }),
                );
            })
          : new Response(
              JSON.stringify({ destination: "Goa", days: 2, memberCount, memberNames, groupSize }),
            ),
      ),
    );
    return (ok: boolean) => answer(ok);
  };
  const tap = async () => {
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Ravi" } });
    for (const box of ["consent-age", "consent-terms"]) fireEvent.click(screen.getByTestId(box));
    fireEvent.click(screen.getByTestId("button-join-room"));
  };
  const status = () => screen.getByTestId("everybodys-in");

  it("says everybody's in only once the last one has joined", async () => {
    // Keep the page up after joining, to read what it says.
    useAuthStore.setState({ checkSession: () => new Promise(() => {}) } as any);
    const answer = join(3, 4);
    await screen.findByText("3 of 4 are in");
    await tap();
    expect(status()).toHaveTextContent("3 of 4 are in");
    answer(true);
    await waitFor(() => expect(status()).toHaveTextContent(/^Everybody's in$/));
  });

  it("still states the count when joining fails", async () => {
    const answer = join(3, 4);
    await tap();
    answer(false);
    await screen.findByRole("alert");
    expect(status()).toHaveTextContent("3 of 4 are in");
  });

  it("makes no claim without a group size", async () => {
    join(2, 1);
    await screen.findByText("2 are in");
  });
});

describe("joining with an account", () => {
  const room = { destination: "Goa", memberNames: ["Asha"], memberCount: 1, days: 2 };
  const calls: string[] = [];
  const server = (preview: () => Response) =>
    vi.fn(async (url: any, init: any) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "POST") return new Response(JSON.stringify({ tripId: "t9" }));
      if (String(url).includes("/invite/")) return preview();
      return new Response(JSON.stringify({ id: "u1", firstName: "Priya" }));
    });
  const joins = () => calls.filter((c) => c.startsWith("POST"));
  beforeEach(() => {
    calls.length = 0;
    navigate.mockClear();
    sessionStorage.clear();
    useAuthStore.setState({ isAuthenticated: false, user: null, checkSession: async () => {} });
  });
  const signedIn = (isRoomGuest = false) =>
    useAuthStore.setState({
      isAuthenticated: true,
      user: { id: "u1", firstName: "Priya", isRoomGuest } as any,
    });

  it("offers log in and sign up, both coming back to this link", async () => {
    renderJoin(server(() => new Response(JSON.stringify(room))));
    const logIn = await screen.findByRole("link", { name: "Log in" });
    expect(logIn).toHaveAttribute("href", `/signin?returnTo=/join/${mockToken}`);
    expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute(
      "href",
      `/signup?returnTo=/join/${mockToken}`,
    );
  });

  it("joins by itself, once, after they chose to", async () => {
    signedIn();
    joinAfter(mockToken);
    renderJoin(server(() => new Response(JSON.stringify(room))));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/app/trips/t9?vote=first"));
    expect(joins()).toHaveLength(1);
    expect(joinWaiting()).toBeNull();
  });

  it("never joins someone who only opened a link", async () => {
    signedIn();
    joinAfter("another-link");
    renderJoin(server(() => new Response(JSON.stringify(room))));
    await screen.findByTestId("button-join-room");
    expect(screen.queryByTestId("join-account")).not.toBeInTheDocument();
    expect(joins()).toHaveLength(0);
  });

  it("shows nothing but the start page to someone who left", async () => {
    renderJoin(server(() => new Response(JSON.stringify({ code: "LEFT_TRIP" }), { status: 404 })));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/", { replace: true }));
    expect(screen.queryByTestId("invite-invalid")).not.toBeInTheDocument();
  });
});
