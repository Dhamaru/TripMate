import type { DraftStage } from "@shared/draftStages";

/** What each server step means to the person waiting. */
export const STAGE_TEXT: Record<DraftStage, string> = {
  costs: "Checking what this trip costs",
  research: "Looking up what's there",
  draft: "Writing your days",
  check: "Your days are written. Checking they fit together",
  redraft: "Some of it didn't fit. Writing those days again",
  places: "Checking the places and where they are",
  backup: "That draft didn't work out. Building a simpler one from places we can find",
};

/**
 * The plan from a draft request. The server sends a line per step, then the
 * plan; an answer without steps (a mock, an older server) is read as plain JSON.
 */
export async function readDraft(
  res: Response,
  onStage: (stage: DraftStage) => void,
  timeoutMs = 150_000,
): Promise<any> {
  if (!res.body || !res.headers.get("content-type")?.includes("ndjson")) return res.json();
  const reader = res.body.getReader();
  const text = new TextDecoder();
  // The request's own time limit ends once the first step arrives.
  const timer = setTimeout(() => void reader.cancel(), timeoutMs);
  let rest = "";
  let plan: any = null;
  const read = (line: string) => {
    if (!line.trim()) return;
    const said = JSON.parse(line);
    if (said.stage in STAGE_TEXT) onStage(said.stage);
    if (said.plan) plan = said.plan;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + text.decode(value, { stream: true })).split("\n");
      rest = lines.pop()!;
      lines.forEach(read);
    }
    read(rest);
  } finally {
    clearTimeout(timer);
  }
  if (!plan) throw new Error("draft_cut_off");
  return plan;
}
