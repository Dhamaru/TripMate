import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("wouter", async (o) => ({ ...(await o<object>()), useParams: () => ({ id: "e1" }) }));
import JournalDetail from "@/pages/JournalDetail";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u1" }, isAuthenticated: true, isLoading: false }),
}));
afterEach(() => vi.unstubAllGlobals());

it.each([
  [404, "Entry not found"],
  [500, "This entry didn't load"],
])("says the right thing for a %s", async (status, title) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error: "x" }), { status })),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <JournalDetail />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(title, {}, { timeout: 5000 })).toBeInTheDocument();
});
