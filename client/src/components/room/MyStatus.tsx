import { useState } from "react";
import { useLocation } from "wouter";
import { toast } from "@/hooks/use-toast";
import { forgetTrip } from "@/lib/forgetTrip";
import { apiRequestJson, queryClient } from "@/lib/queryClient";
import { useAuthStore, useTripStore } from "@/store";

interface MyStatusProps {
  tripId: string;
  out: boolean;
}

function useStatus(tripId: string) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (
    method: "PUT" | "DELETE",
    path: string,
    body: unknown,
    then: () => unknown,
  ) => {
    setBusy(true);
    setFailed(false);
    try {
      await apiRequestJson(method, `/api/v1/trips/${tripId}/collaborators/${path}`, body);
    } catch {
      setBusy(false);
      setFailed(true);
      return;
    }
    // Saved. A refresh that fails isn't a failed save.
    await Promise.resolve(then()).catch(() => {});
    setBusy(false);
  };
  // Other people hear about it over the socket; this page asks again.
  const setOut = (out: boolean) =>
    run("PUT", "me/out", { out }, () =>
      Promise.all([
        useTripStore.getState().fetchTrip(tripId),
        queryClient.invalidateQueries({ queryKey: ["trips", tripId, "collaborators"] }),
      ]),
    );
  const error = failed && (
    <p className="room-error" role="alert">
      That didn't save. Tap to try again.
    </p>
  );
  return { busy, error, run, setOut };
}

/** Where the voting prompt was, for someone who can't make it. */
export function OutNote({ tripId }: { tripId: string }) {
  const { busy, error, setOut } = useStatus(tripId);
  return (
    <section className="brief-vote" aria-labelledby="out-note" data-testid="out-note">
      <div>
        <h2 id="out-note" className="brief-lead">
          You're out of this trip
        </h2>
        <p>Your votes are kept, but they don't count while you're out.</p>
        {error}
      </div>
      <button
        type="button"
        className="btn btn-main"
        disabled={busy}
        onClick={() => void setOut(false)}
        data-testid="button-im-back"
      >
        I'm back
      </button>
    </section>
  );
}

/** "Can't make it" and "Leave trip", for everyone but the organiser. */
export function MyStatus({ tripId, out }: MyStatusProps) {
  const { busy, error, run, setOut } = useStatus(tripId);
  const [leaving, setLeaving] = useState(false);
  const [, navigate] = useLocation();
  const isRoomGuest = useAuthStore((s) => Boolean((s.user as any)?.isRoomGuest));

  const leave = () =>
    run("DELETE", "me", undefined, async () => {
      await forgetTrip(tripId);
      // A guest on no other trip is signed out by the server as they go.
      if (isRoomGuest) await useAuthStore.getState().checkSession();
      const here = useAuthStore.getState().user;
      toast({ title: "You left the trip" });
      navigate(!here ? "/" : isRoomGuest ? "/app/home" : "/app/trips", { replace: true });
    });

  if (leaving) {
    return (
      <div className="my-status my-status-ask" data-testid="leave-trip">
        <h3>Leave this trip?</h3>
        <p>
          You lose access and your votes come off.{" "}
          <strong>You won't be able to rejoin with this link.</strong>
        </p>
        {error}
        <div className="my-status-row">
          <button type="button" className="btn" disabled={busy} onClick={() => void leave()}>
            Leave trip
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setLeaving(false)}>
            Stay
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="my-status">
      {error}
      <div className="my-status-row">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void setOut(!out)}
          data-testid="button-my-status"
        >
          {out ? "I'm back" : "Can't make it"}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setLeaving(true)}
          data-testid="button-leave-trip"
        >
          Leave trip
        </button>
      </div>
    </div>
  );
}
