import { useEffect, useState } from "react";

/**
 * Someone who just joined, or tapped the reminder, starts at the first stop they
 * haven't voted on (`?vote=first`). True for the rest of that visit.
 */
export function useLanding(ready: boolean, toFirst: () => void) {
  const [asked] = useState(
    () => new URLSearchParams(window.location.search).get("vote") === "first",
  );
  useEffect(() => {
    if (!asked || !ready) return;
    // Once: a reload or the back button shouldn't jump again.
    const url = new URL(window.location.href);
    if (!url.searchParams.has("vote")) return;
    url.searchParams.delete("vote");
    window.history.replaceState(window.history.state, "", url);
    // After the page has settled at its top, as every page does when it opens.
    const timer = setTimeout(toFirst, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, ready]);
  return asked;
}
