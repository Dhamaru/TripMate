import { useEffect, useState } from "react";
import { onPhone } from "@/lib/mapSheet";
import "@/components/tools.css";

const TOOL_NOTES = {
  packing: {
    line: "A checklist for each trip, or one of your own.",
    points: [
      "Start from what the trip needs, then add your own things.",
      "Tick things off as they go in the bag.",
      "It saves itself, so it's there on your other devices.",
    ],
  },
  currency: {
    line: "What a price is in your own money.",
    points: [
      "Type an amount and pick the two currencies.",
      "Check what your trip budget is worth there.",
    ],
  },
  weather: {
    line: "The forecast for any place.",
    points: ["Search for a town, or use where you are now.", "See the days ahead before you pack."],
  },
  translate: {
    line: "Say something in their language, and read the reply.",
    points: [
      "Pick your language and theirs.",
      "Type what you want to say and show them the answer.",
      "Paste in what they wrote to read it in yours.",
    ],
  },
  maps: {
    line: "Find places, get directions and keep spots for later.",
    points: [
      "Search for a place to see it on the map.",
      "Directions need a start and an end.",
      "Download an area to open it with no signal.",
    ],
  },
  emergency: {
    line: "Who to call, and the nearest hospitals and police.",
    points: [
      "Use where you are now, or search for a place.",
      "Numbers are for the country you're looking at.",
    ],
  },
} as const;

/**
 * What a tool is for. Open the first time you use it, folded away after that. On a phone
 * the Maps one starts folded: the map takes the top, and open it hid the search box.
 */
export function ToolAbout({ tool }: { tool: keyof typeof TOOL_NOTES }) {
  const key = `tripmate-tool-seen-${tool}`;
  const [first] = useState(() => {
    if (tool === "maps" && onPhone()) return false;
    try {
      return !localStorage.getItem(key);
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, "1");
    } catch {
      // Storage is off: it just stays folded.
    }
  }, [key]);
  const { line, points } = TOOL_NOTES[tool];
  return (
    <details className="tool-about" open={first} data-testid={`about-${tool}`}>
      <summary>{line}</summary>
      <ul>
        {points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </details>
  );
}
