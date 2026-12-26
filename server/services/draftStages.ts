// Tells the browser which step a draft is on. Like the cancel signal in
// untilCancelled.ts, the listener travels with the async work.

import { AsyncLocalStorage } from "node:async_hooks";
import type { Response } from "express";
import type { DraftStage } from "@shared/draftStages";

const listener = new AsyncLocalStorage<(stage: DraftStage) => void>();

/** Run `work`; every tellStage() inside it reaches `hear`. */
export const hearStages = <T>(hear: (stage: DraftStage) => void, work: () => T): T =>
  listener.run(hear, work);

export const tellStage = (stage: DraftStage) => listener.getStore()?.(stage);

/** Answers with one JSON line per stage, and the plan on the last line. */
export function stageStream(res: Response) {
  const line = (data: object) => {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) {
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      // no-transform: gzip would hold the lines back until the end.
      res.setHeader("Cache-Control", "no-store, no-transform");
    }
    res.write(`${JSON.stringify(data)}\n`);
  };
  const started = Date.now();
  return {
    tell: (stage: DraftStage) => {
      // So the logs say where a slow draft's time went.
      console.log(`[draft] ${stage} at ${((Date.now() - started) / 1000).toFixed(1)}s`);
      line({ stage });
    },
    finish: (plan: unknown) => {
      console.log(`[draft] done at ${((Date.now() - started) / 1000).toFixed(1)}s`);
      line({ plan });
      res.end();
    },
  };
}
