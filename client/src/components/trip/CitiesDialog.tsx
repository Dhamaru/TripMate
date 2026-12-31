import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, friendlyMessage, invalidateTrips } from "@/lib/queryClient";
import { useTripStore } from "@/store";
import { placesOf, short, type LostStop, type Place } from "@shared/places";
import type { Trip } from "@/types/api.types";
import { PlacesEditor, placesProblem, toPlaces, toRows } from "./PlacesEditor";

const stops = (n: number) => `${n} ${n === 1 ? "stop" : "stops"}`;

/** "2 stops from Agra are now on day 2 in Jaipur." */
export function movedText(moved: LostStop[]) {
  const groups = new Map<string, LostStop[]>();
  for (const s of moved) {
    const key = `${s.city}|${s.toDay}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()]
    .map(
      (g) =>
        `${stops(g.length)} from ${short(g[0].city)} ${g.length === 1 ? "is" : "are"} now on day ${g[0].toDay} in ${short(g[0].toCity)}.`,
    )
    .join(" ");
}

type Answer = { trip: Trip; moved: LostStop[] } | { ask: LostStop[] };

/** Which cities the trip visits, in what order and for how long. */
export function CitiesDialog({
  trip,
  open,
  onOpenChange,
}: {
  trip: Trip;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const id = String(trip.id || trip._id);
  const [rows, setRows] = useState(() => toRows(placesOf(trip)));
  // The cities when this opened: a friend may change them meanwhile.
  const [base, setBase] = useState<string[]>([]);
  const [lost, setLost] = useState<LostStop[] | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!open) return;
    const now = placesOf(trip);
    setRows(toRows(now));
    setBase(now.map((p) => p.id));
    setLost(null);
    setProblem("");
    // Only when it opens: a refresh behind it must not undo what's being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = useMutation({
    mutationFn: async (answer: "move" | "delete" | undefined): Promise<Answer> => {
      const places: Place[] = toPlaces(rows);
      const res = await apiRequest("PUT", `/api/v1/trips/${id}/places`, {
        places,
        base,
        ...(answer ? { stops: answer, lost: lost?.map((s) => String(s.id)) } : {}),
      });
      const body = await res.json().catch(() => null);
      if (res.status === 409 && body?.code === "STOPS_WITHOUT_A_DAY") return { ask: body.stops };
      if (!res.ok || !body?.trip) throw new Error(body?.error || friendlyMessage(res.status, ""));
      return body;
    },
    onSuccess: (answer) => {
      if ("ask" in answer) {
        setLost(answer.ask);
        return;
      }
      useTripStore.getState().setCurrentTrip(answer.trip);
      invalidateTrips();
      onOpenChange(false);
      toast({ title: "Cities saved", description: movedText(answer.moved) || undefined });
    },
    onError: (error: Error) => setProblem(error.message),
  });

  const submit = () => {
    const wrong = placesProblem(rows);
    setProblem(wrong);
    if (!wrong) save.mutate(undefined);
  };
  const busy = save.isPending;
  const alert = problem && (
    <p role="alert" className="font-semibold" data-testid="cities-problem">
      {problem}
    </p>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent data-testid="cities-dialog">
        {lost ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {lost.length === 1 ? "1 stop loses its day" : `${lost.length} stops lose their day`}
              </DialogTitle>
              <DialogDescription>
                {lost.length === 1 ? "It's" : "They're"} on a day that's going. Nothing has been
                saved yet.
              </DialogDescription>
            </DialogHeader>
            <ul className="rows max-h-[40dvh] overflow-y-auto" data-testid="lost-stops">
              {lost.map((s, i) => (
                <li key={s.id ?? i} className="py-3">
                  <strong className="block">{s.title}</strong>
                  <span className="text-muted-foreground">
                    Day {s.day} in {short(s.city)}
                    {s.votes > 0 && `, ${s.votes} ${s.votes === 1 ? "vote" : "votes"}`}. It would
                    move to day {s.toDay} in {short(s.toCity)}.
                  </span>
                </li>
              ))}
            </ul>
            {alert}
            <div className="grid gap-3">
              <Button
                onClick={() => save.mutate("move")}
                disabled={busy}
                data-testid="button-move-stops"
              >
                {busy ? "Saving" : lost.length === 1 ? "Move it and save" : "Move them and save"}
              </Button>
              <Button
                variant="outline"
                onClick={() => save.mutate("delete")}
                disabled={busy}
                data-testid="button-delete-stops"
              >
                {lost.length === 1 ? "Delete it, with its votes" : "Delete them, with their votes"}
              </Button>
              <Button variant="ghost" onClick={() => setLost(null)} disabled={busy}>
                Go back
              </Button>
            </div>
          </>
        ) : (
          <form
            className="grid gap-5"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>Cities</DialogTitle>
              <DialogDescription>
                In the order you'll visit them. Each city's days move with it, stops and votes
                included.
              </DialogDescription>
            </DialogHeader>
            <PlacesEditor
              rows={rows}
              onChange={(next) => {
                setRows(next);
                setProblem("");
              }}
              currency={trip.currency || "INR"}
              people={Number(trip.groupSize) || 1}
            />
            {alert}
            <Button type="submit" disabled={busy} data-testid="button-save-cities">
              {busy ? "Saving" : "Save cities"}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
