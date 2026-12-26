import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CollaboratorManager } from "@/components/collaboration/CollaboratorManager";
import { useAuthStore } from "@/store";

const calls: string[] = [];
let removeOk = true;

async function openTeam(hasInviteLink = true) {
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") calls.push(`${method} ${url} ${init?.body ?? ""}`.trim());
    if (method === "DELETE") return new Response("{}", { status: removeOk ? 200 : 500 });
    if (String(url).endsWith("/invite"))
      return new Response(JSON.stringify({ inviteToken: "new" }));
    if (String(url).endsWith("/left"))
      return new Response(
        JSON.stringify(calls.some((c) => /left/.test(c)) ? [] : [{ id: "l1", name: "Ravi" }]),
      );
    if (String(url).endsWith("/collaborators"))
      return new Response(
        JSON.stringify([{ role: "viewer", userId: { id: "g1", firstName: "Meera" } }]),
      );
    return new Response("{}");
  }) as any;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CollaboratorManager tripId="t1" ownerId="o1" hasInviteLink={hasInviteLink} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByTestId("button-trip-team"));
  await screen.findByRole("button", { name: "Remove Meera" });
}
async function openRemove(hasInviteLink = true) {
  await openTeam(hasInviteLink);
  fireEvent.click(screen.getByRole("button", { name: "Remove Meera" }));
}

describe("removing a member", () => {
  beforeEach(() => {
    calls.length = 0;
    removeOk = true;
    useAuthStore.setState({ user: { id: "o1", firstName: "Asha" } as any });
  });

  it("says what happens to the link, and does nothing until confirmed", async () => {
    await openRemove();
    expect(screen.getByTestId("remove-member")).toHaveTextContent(
      "The invite link stops working for them, unless you allow them back",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("remove-member")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("removes them and resets the link in one step, in that order", async () => {
    await openRemove();
    fireEvent.click(screen.getByRole("button", { name: "Remove and reset invite link" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toMatch(/^DELETE .*\/collaborators\/g1/);
    expect(calls[1]).toMatch(/^POST .*\/invite \{"rotate":true\}/);
  });

  it("can remove without touching the link", async () => {
    await openRemove();
    fireEvent.click(screen.getByRole("button", { name: "Only remove" }));
    await waitFor(() => expect(screen.queryByTestId("remove-member")).not.toBeInTheDocument());
    expect(calls).toHaveLength(1);
  });

  it("lists who left, and lets them back", async () => {
    await openTeam();
    fireEvent.click(await screen.findByRole("button", { name: "Allow Ravi back" }));
    await waitFor(() => expect(screen.queryByTestId("left-trip")).not.toBeInTheDocument());
    expect(calls).toEqual(["DELETE /api/v1/trips/t1/left/l1"]);
  });

  it("leaves the link alone when the removal fails", async () => {
    removeOk = false;
    await openRemove();
    fireEvent.click(screen.getByRole("button", { name: "Remove and reset invite link" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Only remove" })).toBeEnabled());
    expect(calls.filter((c) => c.startsWith("POST"))).toEqual([]);
    expect(screen.getByTestId("remove-member")).toBeInTheDocument();
  });

  it("doesn't mention a link on a trip that has none", async () => {
    await openRemove(false);
    expect(screen.getByTestId("remove-member")).not.toHaveTextContent("link");
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });
});

describe("resetting the invite link", () => {
  beforeEach(() => {
    calls.length = 0;
    useAuthStore.setState({ user: { id: "o1", firstName: "Asha" } as any });
  });

  it("asks first, and cancelling changes nothing", async () => {
    await openTeam();
    fireEvent.click(screen.getByTestId("button-reset-invite"));
    expect(screen.getByTestId("reset-invite")).toHaveTextContent("The old link stops working");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("reset-invite")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("resets once confirmed and removes nobody", async () => {
    await openTeam();
    fireEvent.click(screen.getByTestId("button-reset-invite"));
    fireEvent.click(screen.getByRole("button", { name: "Reset link" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatch(/^POST .*\/invite \{"rotate":true\}/);
    await waitFor(() => expect(screen.queryByTestId("reset-invite")).not.toBeInTheDocument());
  });

  it("isn't offered when there is no link", async () => {
    await openTeam(false);
    expect(screen.queryByTestId("button-reset-invite")).not.toBeInTheDocument();
  });
});
