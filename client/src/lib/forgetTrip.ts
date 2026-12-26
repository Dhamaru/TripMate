import { queryClient } from "@/lib/queryClient";
import { forgetHost } from "@/lib/roomHost";

/**
 * Takes a trip someone is no longer on out of everything this browser kept, so
 * no later visit, Back button or bad connection can bring it up again. Maps they
 * chose to download are theirs to delete.
 */
export async function forgetTrip(id: string) {
  forgetHost(id);
  // The invite preview remembers that they had joined.
  const about = (key: string) => key.includes(id) || key.includes("invite");
  queryClient.removeQueries({ predicate: (q) => about(JSON.stringify(q.queryKey)) });
  queryClient.removeQueries({ queryKey: ["guest-rooms"] });
  void queryClient.invalidateQueries({
    predicate: (q) => String(q.queryKey[0]).startsWith("/api/v1/trips"),
  });
  if (typeof caches === "undefined") return;
  try {
    const saved = await caches.open("trips-api-cache");
    for (const request of await saved.keys()) {
      const { pathname } = new URL(request.url);
      if (about(pathname) || pathname === "/api/v1/trips") await saved.delete(request);
    }
  } catch {
    /* no storage: nothing was kept */
  }
}
