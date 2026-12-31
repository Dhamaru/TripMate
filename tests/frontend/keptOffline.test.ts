import { describe, expect, it, vi } from "vitest";
import { forgetTrip } from "@/lib/forgetTrip";
import { keptOffline } from "@/lib/keptOffline";

describe("what opens without a connection", () => {
  it("keeps trips, packing lists and journal entries, and nothing else", () => {
    for (const p of ["trips", "trips/a1", "packing-lists", "journal", "journal/j1"])
      expect(keptOffline(`/api/v1/${p}`), p).toBe(true);
    // Photos would push the trips out. Accounts and answers from Atlas aren't kept.
    for (const p of ["journal/photo/x.jpg", "auth/user", "agent/chat", "journalx", "tripsy"])
      expect(keptOffline(`/api/v1/${p}`), p).toBe(false);
  });

  it("forgets the packing lists of a trip someone left", async () => {
    const kept = ["trips", "trips/t1/expenses", "trips/t2", "packing-lists", "journal"];
    const gone: string[] = [];
    const saved = {
      keys: async () => kept.map((p) => ({ url: `https://x.test/api/v1/${p}` })),
      delete: async (r: { url: string }) => gone.push(r.url.split("/v1/")[1]),
    };
    vi.stubGlobal("caches", { open: async () => saved });
    await forgetTrip("t1");
    vi.unstubAllGlobals();
    expect(gone).toEqual(["trips", "trips/t1/expenses", "packing-lists"]);
  });
});
