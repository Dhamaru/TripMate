import { cn } from "@/lib/utils";

const CLASSES: Record<string, string> = {
  planning: "tag",
  active: "tag tag-on",
  completed: "tag tag-off",
};

const LABELS: Record<string, string> = {
  planning: "Planning",
  active: "Active",
  completed: "Completed",
};

/** Outlined while planning, filled while travelling, plain once done. */
export function TripStatusBadge({
  status,
  className,
}: {
  status?: string;
  className?: string;
}) {
  const key = status && LABELS[status] ? status : "planning";
  return (
    <span
      className={cn(
        CLASSES[key],
        className,
      )}
      aria-label={`Trip status: ${LABELS[key]}`}
      data-testid="trip-status"
    >
      {LABELS[key]}
    </span>
  );
}
