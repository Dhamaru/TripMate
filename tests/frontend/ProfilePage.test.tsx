import { describe, it, expect, beforeEach } from "vitest";
import { onlineManager } from "@tanstack/react-query";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "../mocks/server";
import { queryClient } from "../../client/src/lib/queryClient";
import Profile from "../../client/src/pages/Profile";

// Profile.tsx fetches its data via react-query from /api/v1/auth/user with
// no explicit queryFn — it relies on the app's global default queryFn
// (getQueryFn, keyed off the queryKey as a URL), so tests must use the real
// queryClient singleton rather than a bare `new QueryClient()`, which has
// no fetcher and would hang the query forever.
// It also does not read from useAuthStore, and there is no "preferences"
// object on the User model (only flat fields like firstName/lastName/homeCity).
beforeEach(() => {
  queryClient.clear();
});

function renderProfile() {
  render(
    <QueryClientProvider client={queryClient}>
      <Profile />
    </QueryClientProvider>,
  );
}

describe("ProfilePage", () => {
  it("should display user information", async () => {
    server.use(
      http.get("*/api/v1/auth/user", () =>
        HttpResponse.json({ firstName: "Dhamaru", lastName: "K", email: "traveler@example.com" }),
      ),
    );

    renderProfile();
    expect(await screen.findByDisplayValue("Dhamaru")).toBeInTheDocument();
    expect(screen.getByDisplayValue("K")).toBeInTheDocument();
    expect(screen.getByDisplayValue("traveler@example.com")).toBeInTheDocument();
  });

  it("should allow editing the first name field", async () => {
    server.use(
      http.get("*/api/v1/auth/user", () =>
        HttpResponse.json({ firstName: "Dhamaru", lastName: "K", email: "traveler@example.com" }),
      ),
    );

    renderProfile();
    const firstNameInput = await screen.findByDisplayValue("Dhamaru");
    fireEvent.change(firstNameInput, { target: { value: "Dhruv" } });
    expect(firstNameInput).toHaveValue("Dhruv");
  });

  it("takes a phone number off when you empty it", async () => {
    let sent: any;
    server.use(
      http.get("*/api/v1/auth/user", () =>
        HttpResponse.json({ firstName: "Asha", lastName: "K", phoneNumber: "+91 9876543210" }),
      ),
      http.put("*/api/v1/auth/user", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(sent);
      }),
    );
    renderProfile();
    const phone = await screen.findByDisplayValue("9876543210");
    fireEvent.change(phone, { target: { value: "" } });
    fireEvent.submit(phone.closest("form")!);
    await waitFor(() => expect(sent?.phoneNumber).toBe(""));
  });

  it("says a change didn't save when there's no signal, instead of saving for ever", async () => {
    server.use(
      http.get("*/api/v1/auth/user", () =>
        HttpResponse.json({ firstName: "Asha", lastName: "K", email: "a@example.com" }),
      ),
      http.put("*/api/v1/auth/user", () => HttpResponse.error()),
    );
    renderProfile();
    const name = await screen.findByDisplayValue("Asha");
    onlineManager.setOnline(false);
    try {
      fireEvent.submit(name.closest("form")!);
      await waitFor(() =>
        expect(queryClient.getMutationCache().getAll().at(-1)?.state.status).toBe("error"),
      );
    } finally {
      onlineManager.setOnline(true);
    }
    expect(await screen.findByRole("button", { name: "Save changes" })).toBeEnabled();
  });
});
