import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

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
}

/** Nothing here yet, or something failed: say so, then offer the way on. */
export function Empty({ title, children, action, testId, page }: EmptyProps) {
  const Title = page ? "h1" : "h2";
  return (
    <div className="empty" data-testid={testId}>
      <Title>{title}</Title>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** Loading, held still. */
export function Still({ label }: { label: string }) {
  return (
    <div className="still py-6" role="status">
      <p className="text-muted-foreground">{label}</p>
      <span />
      <span />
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
