import { useEffect, useState } from "react";
import {
  answeredAboutNotifications,
  shouldAskAboutNotifications,
  turnOnNotifications,
} from "@/lib/push";

/** Asks once, on the trip you just made or joined. "Not now" ends it. */
export function NotifyPrompt() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let here = true;
    void shouldAskAboutNotifications().then((ask) => here && setOpen(ask));
    return () => {
      here = false;
    };
  }, []);

  const turnOn = async () => {
    setBusy(true);
    const wrong = await turnOnNotifications().catch(() => "Try again in a moment.");
    setBusy(false);
    if (wrong) return setProblem(wrong);
    answeredAboutNotifications(false);
    setOpen(false);
  };

  if (!open) return null;
  return (
    <section className="notify-ask" aria-labelledby="notify-ask" data-testid="notify-ask">
      <div>
        <h2 id="notify-ask">Want a nudge about this trip?</h2>
        <p>
          Reminders before you go, and when friends vote or join. Between 8am and 8pm your time, or
          local time once the trip starts.
        </p>
        {problem && (
          <p className="room-error" role="alert">
            {problem}
          </p>
        )}
      </div>
      <div className="notify-ask-row">
        <button
          type="button"
          className="btn btn-main"
          disabled={busy}
          onClick={() => void turnOn()}
          data-testid="notify-on"
        >
          Turn on
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            answeredAboutNotifications(true);
            setOpen(false);
          }}
          data-testid="notify-not-now"
        >
          Not now
        </button>
      </div>
    </section>
  );
}
