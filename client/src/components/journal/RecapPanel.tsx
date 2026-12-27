// Task 15 — Recap panel component

import { Still } from "@/components/page/PageParts";
import { useState, useMemo } from "react";
import { apiRequestJson } from "../../lib/queryClient";
import { RecapCard } from "./RecapCard";

interface Props {
  tripId: string;
  destination: string;
  entryCount: number;
  onRecapSaved: () => void;
  recapJournalEntry?: any; // New: Pass existing recap if found
}

type State = "idle" | "loading" | "done" | "error";
const MIN_ENTRIES = 3;

export function RecapPanel({
  tripId,
  destination,
  entryCount,
  onRecapSaved,
  recapJournalEntry,
}: Props) {
  const [state, setState] = useState<State>(recapJournalEntry ? "done" : "idle");
  const [error, setError] = useState<string | null>(null);

  const canGenerate = entryCount >= MIN_ENTRIES;

  const recap = useMemo(() => {
    return recapJournalEntry?.recapMeta || null;
  }, [recapJournalEntry]);

  const handleGenerate = async () => {
    setState("loading");
    setError(null);
    try {
      await apiRequestJson("POST", `/api/v1/journal/recap/${tripId}`);
      setState("done");
      onRecapSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "The recap didn't come through");
      setState("error");
    }
  };

  if (!canGenerate) return null;

  return (
    <div className="recap-panel">
      {state === "idle" && (
        <button
          type="button"
          className="btn"
          onClick={() => void handleGenerate()}
          aria-label="Generate AI trip recap from journal entries"
        >
          Write the trip recap
        </button>
      )}

      {state === "loading" && <Still small label="Atlas is writing your recap" />}

      {state === "done" && recap && <RecapCard recap={recap} destination={destination} />}

      {state === "done" && !recap && <p role="status">Recap saved to your journal</p>}

      {state === "error" && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-semibold">{error}</p>
          <button type="button" className="btn btn-sm" onClick={() => void handleGenerate()}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
