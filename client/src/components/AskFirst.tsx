import { useRef } from "react";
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
import { useAsking, type Question } from "@/lib/askFirst";

/** The one "are you sure" for the whole app. Rendered once, in App. */
export function AskFirst() {
  const { question, answer } = useAsking();
  // Its words stay while it fades out.
  const last = useRef<Question | null>(null);
  if (question) last.current = question;
  const said = last.current;
  return (
    <AlertDialog open={!!question} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialogContent data-testid="ask-first">
        <AlertDialogHeader>
          <AlertDialogTitle>{said?.title}</AlertDialogTitle>
          <AlertDialogDescription>{said?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="ask-first-no">{said?.no ?? "Cancel"}</AlertDialogCancel>
          <AlertDialogAction data-testid="ask-first-yes" onClick={() => answer(true)}>
            {said?.yes}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
