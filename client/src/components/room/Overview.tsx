import { useEffect, useState, type ReactNode, type Ref } from "react";

export interface Spot {
  id: string;
  title: string;
  day: number | string;
  /** Ranks the spot: everyone in, minus everyone skipping. */
  score: number;
  going?: string;
}

/** The three best-scoring spots. Nothing with a zero or worse counts as a pick. */
export function topThree(spots: Spot[]): Spot[] {
  return spots
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

interface VotePromptProps {
  total: number;
  left: number;
  onJump: () => void;
  statusRef?: Ref<HTMLElement>;
}

/** What needs you, and the way to it. */
export function VotePrompt({ total, left, onJump, statusRef }: VotePromptProps) {
  return (
    <section className="brief-vote" ref={statusRef} aria-labelledby="brief-vote">
      <div>
        <h2 id="brief-vote" className="brief-lead">
          {total === 0
            ? "Nothing to vote on yet"
            : left === 0
              ? "You've voted on everything"
              : `${left} ${left === 1 ? "spot needs" : "spots need"} your vote`}
        </h2>
        {total === 0 && <p>Spots show up here as soon as they're added.</p>}
        {total > 0 && (
          <p data-testid="vote-progress">
            {left === 0 ? "All voted. Change yours any time." : `${total - left} of ${total} voted`}
          </p>
        )}
      </div>
      {left > 0 && (
        <button type="button" className="btn btn-main" onClick={onJump} data-testid="vote-jump">
          {left === total ? "Start voting" : "Next spot"}
        </button>
      )}
    </section>
  );
}

/** What's winning, and who's in. */
export function TripBrief({
  top,
  onPick,
  children,
}: {
  top: Spot[];
  onPick: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="brief">
      {top.length > 0 && (
        <section aria-labelledby="brief-top" data-testid="top-picks">
          <h2 id="brief-top">Top picks</h2>
          <ol className="top-picks">
            {top.map((s) => (
              <li key={s.id}>
                <a
                  href={`#spot-${s.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onPick(s.id);
                  }}
                >
                  <span>
                    <strong>{s.title}</strong>
                    <span>Day {s.day}</span>
                  </span>
                  <span className="score-in">
                    <b>{s.going}</b> in
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}
      <section aria-labelledby="brief-crew" data-testid="who-is-in">
        <h2 id="brief-crew">Who's in</h2>
        {children}
      </section>
    </div>
  );
}

interface DayStripProps {
  days: Array<{ index: number; label: number | string; count: number }>;
  /** The day of a marked spot; it wins over the scroll position. */
  litDay?: number;
}

/** Jumps to a day, and marks the `.plan-day[data-day]` you're reading. */
export function DayStrip({ days, litDay }: DayStripProps) {
  const [seenDay, setCurrent] = useState(days[0]?.index);
  const current = litDay ?? seenDay;
  const dayCount = days.length;
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(
      (entries) => {
        const hit = entries.find((e) => e.isIntersecting);
        if (hit) setCurrent(Number((hit.target as HTMLElement).dataset.day));
      },
      { rootMargin: "-25% 0px -70% 0px" },
    );
    document.querySelectorAll(".plan-day[data-day]").forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  }, [dayCount]);

  return (
    <nav className="day-strip" aria-label="Days">
      {days.map((d) => (
        <a
          key={d.index}
          href={`#day-${d.label}`}
          aria-current={current === d.index ? "true" : undefined}
        >
          <b>Day {d.label}</b>
          <span>
            {d.count === 0 ? "Nothing yet" : `${d.count} ${d.count === 1 ? "spot" : "spots"}`}
          </span>
        </a>
      ))}
    </nav>
  );
}
