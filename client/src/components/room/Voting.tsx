import { useEffect, useState, type FormEvent } from "react";
import { Score } from "./RoomParts";
import { TripOn } from "./TripOn";
import { apiRequestJson } from "@/lib/queryClient";
import { asVote, isClosed, tally } from "@/lib/votes";
import { useTripStore } from "@/store";
import type { Trip } from "@/types/api.types";
import "./voting.css";

const HOUR = 3_600_000;

/** "Sunday 4 January, 6:00 pm", on this device's clock. */
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  });

/** What a date and time box holds, which has no time zone of its own. */
const forInput = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** Two days from now at 6pm, so the day-before reminder lands in the daytime. */
const suggested = () => {
  const d = new Date(Date.now() + 48 * HOUR);
  d.setHours(18, 0, 0, 0);
  return d;
};

function useSave(tripId: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (method: "PUT" | "POST", path: string, body: object = {}) => {
    setBusy(true);
    setError("");
    try {
      await apiRequestJson(method, `/api/v1/trips/${tripId}/voting${path}`, body);
      await useTripStore.getState().fetchTrip(tripId);
      return true;
    } catch (e: any) {
      setError(e?.message || "That didn't save. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const problem = error && (
    <p className="room-error" role="alert">
      {error}
    </p>
  );
  return { busy, problem, save, setError };
}

/** The organiser's date and time box, for a first deadline, a new one, or another round. */
function Deadline({ trip, closed, onDone }: { trip: Trip; closed: boolean; onDone: () => void }) {
  const now = trip.voting?.closesAt;
  const open = Boolean(now) && !closed;
  const [at, setAt] = useState(() => forInput(open ? new Date(now!) : suggested()));
  const { busy, problem, save, setError } = useSave(String(trip.id || trip._id));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const d = new Date(at);
    if (!(d.getTime() > Date.now())) return setError("Pick a time that hasn't passed.");
    if (await save("PUT", "", { closesAt: d.toISOString() })) onDone();
  };
  const then = async (saving: Promise<boolean>) => {
    if (await saving) onDone();
  };
  return (
    <form className="vote-close-form" onSubmit={submit} data-testid="deadline-form" noValidate>
      <label htmlFor="voting-closes">Voting closes</label>
      <input
        id="voting-closes"
        type="datetime-local"
        value={at}
        min={forInput(new Date())}
        onChange={(e) => setAt(e.target.value)}
        data-testid="input-voting-closes"
      />
      {problem}
      <div className="vote-close-row">
        <button
          type="submit"
          className="btn btn-main"
          disabled={busy}
          data-testid="button-save-deadline"
        >
          {closed ? "Reopen voting" : "Save"}
        </button>
        {open && (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void then(save("POST", "/close"))}
              data-testid="button-close-now"
            >
              Close now
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void then(save("PUT", "", { closesAt: null }))}
              data-testid="button-no-deadline"
            >
              No deadline
            </button>
          </>
        )}
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
      {closed && <p>Skipped stops go back in the plan, and everyone's votes are kept.</p>}
    </form>
  );
}

/** Stops nobody settled: the organiser keeps or skips each one. */
function ToDecide({ trip }: { trip: Trip }) {
  const { busy, problem, save } = useSave(String(trip.id || trip._id));
  const open = new Set(trip.voting?.toDecide);
  return (
    <>
      <ul className="vote-decide" data-testid="to-decide">
        {trip.itinerary.flatMap((d, i) =>
          ((d.activities ?? []) as any[])
            .filter((a) => open.has(String(a.id)))
            .map((a) => (
              <li key={a.id}>
                <div>
                  <strong>{a.title || a.placeName}</strong>
                  <span>Day {d.day ?? i + 1}</span>
                </div>
                <Score {...tally(a, asVote(a.myVote))} />
                <div className="vote-close-row">
                  {[true, false].map((keep) => (
                    <button
                      key={String(keep)}
                      type="button"
                      className="btn"
                      disabled={busy}
                      aria-label={`${keep ? "Keep" : "Skip"} ${a.title || a.placeName}`}
                      onClick={() =>
                        void save("POST", "/decide", { activityId: String(a.id), keep })
                      }
                      data-testid={`decide-${keep ? "keep" : "skip"}-${a.id}`}
                    >
                      {keep ? "Keep" : "Skip"}
                    </button>
                  ))}
                </div>
              </li>
            )),
        )}
      </ul>
      {problem}
    </>
  );
}

interface VotingProps {
  trip: Trip;
  isOwner?: boolean;
  people: Array<{ id?: string; name: string; out?: boolean }>;
}

/** When voting closes, what's left to settle, then "Trip is on". Friends see nothing without a deadline. */
export function Voting({ trip, isOwner = false, people }: VotingProps) {
  const [editing, setEditing] = useState(false);
  const tripId = String(trip.id || trip._id);
  const v = trip.voting;
  const closed = isClosed(trip);
  const counted = Boolean(v?.closedAt);

  // Ask again as the time passes; the server counts the votes when it's asked.
  useEffect(() => {
    if (!v?.closesAt || counted) return;
    const wait = Math.max(0, new Date(v.closesAt).getTime() - Date.now()) + 1000;
    if (wait > 24 * HOUR) return; // They'll have come back by then.
    const timer = setTimeout(() => void useTripStore.getState().fetchTrip(tripId), wait);
    return () => clearTimeout(timer);
  }, [tripId, v?.closesAt, counted]);

  if (!v?.closesAt && !counted && !isOwner) return null;
  const open = v?.toDecide.length ?? 0;
  const stops = trip.itinerary.some((d) => d.activities?.length);
  const host = trip.organiserName || "The organiser";
  return (
    <div className={`voting${closed ? " voting-closed" : ""}`} data-testid="voting">
      {v?.on && <TripOn trip={trip} people={people} />}
      {!v?.on && (v?.closesAt || counted) && (
        <div className="voting-state">
          <h2>
            {!closed
              ? "Voting closes"
              : !counted
                ? "Counting the votes"
                : open === 0
                  ? "Voting has closed"
                  : isOwner
                    ? `${open} ${open === 1 ? "stop is" : "stops are"} yours to settle`
                    : "Voting has closed"}
          </h2>
          {!closed && <p data-testid="voting-closes">{when(v!.closesAt!)}</p>}
          {counted && open > 0 && (
            <p>
              {isOwner
                ? "These had a tie or no votes. Keep or skip each one, and the trip is on."
                : `${host} is settling ${open} ${open === 1 ? "stop" : "stops"} with a tie or no votes.`}
            </p>
          )}
          {counted && open === 0 && !stops && (
            <p>Every stop was skipped, so there's no plan yet.</p>
          )}
        </div>
      )}
      {isOwner && counted && open > 0 && <ToDecide trip={trip} />}
      {isOwner &&
        (editing ? (
          <Deadline trip={trip} closed={closed} onDone={() => setEditing(false)} />
        ) : (
          <button
            type="button"
            className="btn no-print"
            onClick={() => setEditing(true)}
            data-testid="button-voting"
          >
            {closed ? "Reopen voting" : v?.closesAt ? "Change or close" : "Set when voting closes"}
          </button>
        ))}
    </div>
  );
}

/** Stops the group or the organiser left out. Kept here whole, and the organiser can bring one back. */
export function Skipped({ trip, isOwner }: { trip: Trip; isOwner?: boolean }) {
  const { busy, problem, save } = useSave(String(trip.id || trip._id));
  const skipped = trip.voting?.skipped ?? [];
  if (!skipped.length) return null;
  return (
    <section className="skipped" aria-labelledby="skipped" data-testid="skipped">
      <h2 id="skipped">Skipped</h2>
      <p>Out of the plan, but not deleted.</p>
      <ul className="vote-decide">
        {skipped.map(({ dayIndex, activity: a }) => (
          <li key={a.id}>
            <div>
              <strong>{a.title || a.placeName}</strong>
              <span>Day {dayIndex + 1}</span>
            </div>
            <Score {...tally(a, asVote(a.myVote))} />
            {isOwner && (
              <div className="vote-close-row no-print">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  aria-label={`Put back ${a.title || a.placeName}`}
                  onClick={() =>
                    void save("POST", "/decide", { activityId: String(a.id), keep: true })
                  }
                  data-testid={`put-back-${a.id}`}
                >
                  Put back
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {problem}
    </section>
  );
}
