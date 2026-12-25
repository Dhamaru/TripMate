import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Needs a second tap: the first turns it into "Delete?" for 4 seconds, because
 * there is no undo.
 */
export function ConfirmDeleteButton({
  onConfirm,
  label,
  className,
  testId,
  text,
}: {
  onConfirm: () => void;
  label: string;
  className?: string;
  testId?: string;
  /** Shown beside the icon. */
  text?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  return (
    <Button
      type="button"
      variant={armed ? "destructive" : "ghost"}
      size={armed || text ? "sm" : "icon"}
      onClick={(e) => {
        e.stopPropagation();
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
      aria-label={armed ? `Confirm: ${label}` : label}
      data-testid={testId}
      className={className}
    >
      {armed ? (
        "Delete?"
      ) : (
        <>
          <Trash2 aria-hidden />
          {text}
        </>
      )}
    </Button>
  );
}
