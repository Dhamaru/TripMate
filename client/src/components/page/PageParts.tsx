import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { LogoSmall } from "@/components/TripMateLogo";
import { Label } from "@/components/ui/label";
import { useIsFetching } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { queryClient } from "@/lib/queryClient";
import "./parts.css";

interface PageHeadProps {
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** Every page opens the same way: a tall title, one line, then what to do. */
export function PageHead({ title, children, actions, className }: PageHeadProps) {
  return (
    <header className={cn("page-head", className)}>
      <h1>{title}</h1>
      {children && <p>{children}</p>}
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

interface EmptyProps {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  testId?: string;
  /** This is all there is on the page, so its line is the page title. */
  page?: boolean;
  /** Nothing has been added yet: draw the trail. Leave it off when something failed. */
  trail?: boolean;
  /** The next step is on its way: the trail keeps walking until it's here. */
  busy?: boolean;
}

/** Nothing here yet, or something failed: say so, then offer the way on. */
export function Empty({ title, children, action, testId, page, trail, busy }: EmptyProps) {
  const Title = page ? "h1" : "h2";
  return (
    <div className="empty" data-testid={testId} aria-busy={busy || undefined}>
      {trail && <Trail busy={busy} />}
      <Title>{title}</Title>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

// 24 dots along a gentle wave, with a pin at each third of the way.
const DOTS = Array.from({ length: 24 }, (_, i) => {
  const x = 12 + i * 12;
  return { x, y: 48 + Math.round(Math.sin(i / 3.4) * 9) };
});
const PINS = [3, 12, 21];

/** A route drawing itself: dots, then three pins, then an outline card under each. */
function Trail({ busy }: { busy?: boolean }) {
  return (
    <svg
      viewBox="0 0 300 118"
      className="trail"
      data-busy={busy || undefined}
      data-testid="empty-trail"
      aria-hidden="true"
    >
      {DOTS.map((d, i) => (
        <circle key={d.x} cx={d.x} cy={d.y} r="1.8" style={{ "--i": i } as CSSProperties} />
      ))}
      {PINS.map((at, i) => {
        const { x, y } = DOTS[at];
        return (
          <g key={at} style={{ "--i": i } as CSSProperties}>
            <rect className="trail-card" x={x - 34} y={y + 12} width="68" height="42" rx="3" />
            <path
              className="trail-pin"
              d={`M${x} ${y}c-5-9-11-13-11-22a11 11 0 1 1 22 0c0 9-6 13-11 22z`}
            />
          </g>
        );
      })}
    </svg>
  );
}

interface FailedProps {
  /** What it was: "Your templates". */
  what: string;
  onRetry: () => unknown;
  testId?: string;
}

/** One part of a page didn't load. The rest of the page carries on. */
export function Failed({ what, onRetry, testId = "part-failed" }: FailedProps) {
  return (
    <div role="alert" className="failed" data-testid={testId}>
      <p>{what} didn't load.</p>
      <button type="button" className="btn btn-sm" onClick={() => void onRetry()}>
        Try again
      </button>
    </div>
  );
}

// One wait often hands over to the next (the page's code, then its data). The
// logo carries on from where it was instead of starting again.
let since = 0;
let left = -1000;

const SLOW_MS = 10_000;
const WAITING = { type: "active", fetchStatus: "fetching" } as const;

/**
 * The one sign that something is on its way: the logo, and nothing at all for the
 * first 300ms. `small` sits inside a list, a panel or a map.
 */
export function Still({ label, small }: { label: string; small?: boolean }) {
  const [start] = useState(() => {
    const now = performance.now();
    if (now - left > 250) since = now;
    return since - now;
  });
  useEffect(
    () => () => {
      left = performance.now();
    },
    [],
  );
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), Math.max(0, SLOW_MS + start));
    return () => clearTimeout(timer);
  }, [start]);
  // One part of a page: ask again for just that, so nothing typed beside it is lost.
  const waiting = useIsFetching(WAITING, queryClient) > 0;
  const retry = async () => {
    if (!small || !waiting) return window.location.reload();
    // A request that hangs has to be dropped first, or asking again waits for it too.
    await queryClient.cancelQueries(WAITING);
    await queryClient.refetchQueries({ type: "active", predicate: (q) => !q.state.data });
  };
  return (
    <div
      className={small ? "still still-small" : "still"}
      role="status"
      data-testid="still"
      style={{ "--from": `${Math.round(start)}ms` } as CSSProperties}
    >
      <LogoSmall />
      <span className="sr-only">{label}</span>
      {late && (
        <div className="still-late" data-testid="still-late">
          <p>This is taking longer than usual. Your connection may be slow.</p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void retry()}
            data-testid="button-still-retry"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}

interface FieldProps {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}

/** A label, its control, and either a hint or what's wrong. */
export function Field({ id, label, hint, error, children }: FieldProps) {
  return (
    <div className="min-w-0">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 font-semibold">
          {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}
