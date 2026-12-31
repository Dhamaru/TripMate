import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type { DraftStage } from "@shared/draftStages";
import { formatMoney } from "@/lib/currency";
import "./draftSteps.css";

interface DraftAsk {
  /** Every city, when there are several. */
  route?: string;
  destination: string;
  days: number;
  budget?: number;
  currency: string;
}

const ORDER = ["costs", "research", "draft", "check", "places"] as const;
type Step = (typeof ORDER)[number];

/**
 * What the server has said it did, is doing, and has still to do. A step it went
 * past without a word is left out, never ticked.
 */
export function draftSteps(seen: DraftStage[], ask: DraftAsk) {
  const now = seen[seen.length - 1];
  const at: Step | undefined = now === "redraft" || now === "backup" ? "draft" : now;
  const place = ask.route ?? ask.destination.split(",")[0].trim();
  const days = ask.days === 1 ? "one day" : `${ask.days} days`;
  const money = ask.budget ? formatMoney(ask.budget, ask.currency) : "";
  const backup = seen.includes("backup");
  const said: Record<Step, { doing: string; done: string; left: string }> = {
    costs: {
      doing: money
        ? `Checking what ${days} in ${place} costs, against your ${money}`
        : `Checking what ${days} in ${place} costs`,
      done: `Costs for ${place} checked`,
      left: `Check what ${days} in ${place} costs`,
    },
    research: {
      doing: `Looking up what's in ${place}`,
      done: `Looked up what's in ${place}`,
      left: `Look up what's in ${place}`,
    },
    draft: {
      doing:
        now === "backup"
          ? `That draft didn't work out. Building a simpler one from places we can find in ${place}`
          : now === "redraft"
            ? "Some of it didn't fit. Writing those days again"
            : `Writing your ${days} in ${place}`,
      done: `Your ${days} ${ask.days === 1 ? "is" : "are"} written`,
      left: `Write your ${days}`,
    },
    check: {
      doing: "Checking the days fit together",
      done: "Checked the days fit together",
      left: "Check the days fit together",
    },
    places: {
      doing: "Checking the places and where they are",
      done: "Places checked",
      left: "Check the places and where they are",
    },
  };
  const here = at ? ORDER.indexOf(at) : -1;
  return ORDER.flatMap((step, i) => {
    if (i < here && !seen.includes(step) && !(step === "draft" && backup)) return [];
    // A plan that failed its check wasn't checked again after it was replaced.
    if (step === "check" && backup) return [];
    const state = i === here ? "doing" : i < here ? "done" : "left";
    return [{ step, state, text: said[step][state] } as const];
  });
}

interface DraftStepsProps {
  ask: DraftAsk;
  seen: DraftStage[];
}

export function DraftSteps({ ask, seen }: DraftStepsProps) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const from = Date.now();
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const steps = draftSteps(seen, ask);
  const now = steps.find((s) => s.state === "doing");
  const minutes = Math.floor(seconds / 60);
  const clock = `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <>
      <p role="status" className="sr-only" data-testid="draft-stage">
        {now?.text ??
          `Drafting ${ask.days} ${ask.days === 1 ? "day" : "days"} in ${ask.destination}`}
      </p>
      <ol className="draft-steps" data-testid="draft-steps">
        {steps.map(({ step, state, text }) => (
          <li key={step} data-state={state}>
            <span className="draft-mark" aria-hidden="true">
              {state === "done" && <Check size={18} strokeWidth={3} />}
              {state === "doing" && (
                <>
                  <i />
                  <i />
                  <i />
                </>
              )}
            </span>
            <span>
              {text}
              <span className="sr-only">
                {state === "done" ? ", done" : state === "doing" ? ", now" : ", still to do"}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-muted-foreground">
        <span data-testid="draft-clock" aria-hidden="true">
          {clock} so far.
        </span>{" "}
        {seconds < 45
          ? "This can take a minute or two."
          : seconds < 120
            ? "Still working. Your details are safe, and you can cancel to change them."
            : "This is taking longer than usual. You can keep waiting, or cancel and try again."}
      </p>
    </>
  );
}
