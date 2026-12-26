import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { PublicRoute } from "@/components/PublicRoute";
import AuthLayout from "@/components/layout/AuthLayout";
import { ThemeProvider } from "@/components/layout/ThemeProvider";
import SignUpPage from "@/pages/auth/SignUpPage";
import { queryClient } from "@/lib/queryClient";
import { useAuthStore } from "@/store";

let taken = false;
let trips: unknown = [];
const show = (path: string) => {
  window.history.replaceState(null, "", path);
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <PublicRoute>
          <AuthLayout>
            <SignUpPage />
          </AuthLayout>
        </PublicRoute>
      </ThemeProvider>
    </QueryClientProvider>,
  );
};
const fill = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = () => {
  fill(/last name/i, "Kumar");
  fill(/^email/i, "ravi@example.com");
  fill(/password, 6/i, "Secret123!");
  for (const box of ["consent-age", "consent-terms"]) fireEvent.click(screen.getByTestId(box));
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
};

describe("a guest creating an account", () => {
  beforeEach(() => {
    taken = false;
    trips = [];
    queryClient.clear();
    globalThis.fetch = vi.fn(async (url: any) =>
      String(url).includes("/signup")
        ? taken
          ? new Response(JSON.stringify({ error: "User already exists" }), { status: 400 })
          : new Response(JSON.stringify({ user: { id: "guest_1", firstName: "Ravi" } }))
        : new Response(String(url).endsWith("/api/v1/trips") ? JSON.stringify(trips) : "{}"),
    ) as any;
    useAuthStore.setState({
      user: { id: "guest_1", firstName: "Ravi", isRoomGuest: true } as any,
      isAuthenticated: true,
      isLoading: false,
    });
  });

  it("says what comes along, starts from the nickname, and offers only sign-up", () => {
    show("/signup?returnTo=/app/trips/t1");
    expect(screen.getByTestId("guest-signup")).toHaveTextContent("Your trip and your votes come");
    expect(screen.getByLabelText(/first name/i)).toHaveValue("Ravi");
    expect(screen.queryByText(/google/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /sign in/i })).not.toBeInTheDocument();
  });

  it("shows the trip they came from, with its own photo and credit, not Jaipur", async () => {
    const pic = "https://upload.wikimedia.org/wikipedia/commons/oslo.jpg";
    const mine = { id: "t1", destination: "Oslo, Norway", days: 3, imageUrl: pic };
    trips = [
      { id: "t2", destination: "Goa, India", days: 2 },
      { ...mine, imageCredit: { author: "Kari", license: "CC BY 4.0", sourceUrl: "https://x.no" } },
    ];
    show("/signup?returnTo=/app/trips/t1");
    expect(screen.queryByText("Jaipur")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Oslo" })).toBeInTheDocument();
    expect(document.querySelector(".stage-photo")).toHaveAttribute("src", pic);
    expect(screen.getByText("Photo: Kari")).toHaveAttribute("href", "https://x.no");
    expect(screen.queryByText("Jaipur")).not.toBeInTheDocument();
  });

  it("goes back to the trip afterwards", async () => {
    show("/signup?returnTo=/app/trips/t1");
    send();
    await waitFor(() => expect(window.location.pathname).toBe("/app/trips/t1"));
    expect(useAuthStore.getState().user?.isRoomGuest).toBeFalsy();
  });

  it("offers to sign in when the email is taken, and stays a guest", async () => {
    taken = true;
    show("/signup?returnTo=/app/trips/t1");
    send();
    expect(await screen.findByRole("link", { name: "Sign in instead" })).toHaveAttribute(
      "href",
      "/signin?returnTo=/app/trips/t1",
    );
    expect(useAuthStore.getState().user?.isRoomGuest).toBe(true);
  });

  it("lets them open the sign-in page, and sends people with an account home", async () => {
    show("/signin");
    await new Promise((r) => setTimeout(r, 50));
    expect(window.location.pathname).toBe("/signin");
    useAuthStore.setState({ user: { id: "u1", firstName: "Asha" } as any });
    await waitFor(() => expect(window.location.pathname).toBe("/app/home"));
  });
});
