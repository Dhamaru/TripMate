import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Asks before something leaves the map for good. */
export function ConfirmRemove({
  name,
  from,
  onKeep,
  onRemove,
}: {
  /** What would go. Nothing is asked without it. */
  name?: string;
  from: string;
  onKeep: () => void;
  onRemove: () => void;
}) {
  return (
    <AlertDialog open={!!name} onOpenChange={(open) => !open && onKeep()}>
      <AlertDialogContent data-testid="confirm-remove">
        <AlertDialogHeader>
          <AlertDialogTitle className="[overflow-wrap:anywhere]">Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>It goes from {from}. You can't undo this.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={onRemove}>Remove</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
