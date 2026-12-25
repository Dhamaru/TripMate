import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { useAuthStore } from "@/store";

let trips: any[] = [];

function open(path: string, isRoomGuest = true) {
  window.history.replaceState(null, "", path);
  useAuthStore.setState({
    isLoading: false,
    isAuthenticated: true,
    user: { id: "g1", firstName: "Ravi", isRoomGuest } as any,
  });
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(trips))) as any;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ProtectedRoute>
        <p>the page</p>
      </ProtectedRoute>
    </QueryClientProvider>,
  );
}
const joined = (id: string, joinedAt: string) => ({
  id,
  collaborators: [
    { isSelf: false, joinedAt: "2030-01-01" },
    { isSelf: true, joinedAt },
  ],
});

describe("pages a room guest can open", () => {
  beforeEach(() => {
    trips = [joined("old", "2026-12-01"), joined("new", "2026-12-20")];
  });

  it.each(["/app/home", "/app/planner", "/app/trips", "/app/profile", "/app/journal/j1"])(
    "sends them from %s to the room they joined last",
    async (path) => {
      open(path);
      // The page loads its code on demand, which is slow on a busy machine.
      await waitFor(() => expect(window.location.pathname).toBe("/app/trips/new"), {
        timeout: 5000,
      });
    },
  );

  it("never shows the page on the way", () => {
    open("/app/home");
    expect(screen.queryByText("the page")).not.toBeInTheDocument();
  });

  it("leaves their trip alone", () => {
    open("/app/trips/old");
    expect(screen.getByText("the page")).toBeInTheDocument();
  });

  it("says what to do when they aren't on a trip any more", async () => {
    trips = [];
    open("/app/home");
    expect(await screen.findByTestId("guest-no-room")).toHaveTextContent(/invite link/);
  });

  it("doesn't touch people with an account", () => {
    open("/app/home", false);
    expect(screen.getByText("the page")).toBeInTheDocument();
  });
});
