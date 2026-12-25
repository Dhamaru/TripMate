import { useRef, useState } from "react";

interface FocusSpot {
  id: string;
  title: string;
  day: number | string;
  dayIndex: number;
  voted: boolean;
}

/** Marks one spot at a time, until you vote on it or move to another. */
export function useSpotFocus(spots: FocusSpot[]) {
  const [lit, setLit] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  // Where you last were, so "next" goes forward instead of back to the top.
  const last = useRef<string | null>(null);

  const show = (id: string) => {
    const spot = spots.find((s) => s.id === id);
    if (!spot) return;
    last.current = id;
    setLit(id);
    setAnnounce(`Day ${spot.day}, ${spot.title}. ${spot.voted ? "You've voted" : "Not voted yet"}`);
    const row = document.getElementById(`spot-${id}`);
    // Smoothness comes from CSS, which leaves it off for reduced motion.
    row?.scrollIntoView({ block: "center" });
    row?.querySelector("button")?.focus({ preventScroll: true });
  };

  const next = () => {
    const at = spots.findIndex((s) => s.id === last.current);
    const to = spots.find((s, i) => i > at && !s.voted) ?? spots.find((s) => !s.voted);
    if (to) show(to.id);
  };

  /** You voted on a spot: nothing needs pointing at any more. */
  const settle = (id: string) => {
    last.current = id;
    setLit(null);
  };

  return { lit, litDay: spots.find((s) => s.id === lit)?.dayIndex, announce, show, next, settle };
}
