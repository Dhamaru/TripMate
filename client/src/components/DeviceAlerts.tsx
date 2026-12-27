import "./alerts.css";
import { useCallback, useEffect, useId, useState } from "react";
import { Switch } from "@/components/ui/switch";
import {
  alertHelp,
  alertSetup,
  isDesktopApp,
  notificationsOn,
  sendTestNotification,
  turnOffNotifications,
  turnOnNotifications,
} from "@/lib/push";

/** Whether alerts are on here and what stands in the way, checked again on coming back from settings. */
export function useDeviceAlerts() {
  const [setup, setSetup] = useState(alertSetup);
  const [on, setOn] = useState<boolean>();
  const check = useCallback(() => {
    setSetup(alertSetup());
    void notificationsOn().then(setOn);
  }, []);
  useEffect(() => {
    check();
    window.addEventListener("focus", check);
    // Another copy of the switch may have changed it: the bell's and Profile's.
    window.addEventListener("tripmate-alerts", check);
    return () => {
      window.removeEventListener("focus", check);
      window.removeEventListener("tripmate-alerts", check);
    };
  }, [check]);
  return { setup, on: on && setup === "ready", known: on !== undefined };
}

const WHY = {
  ready: "",
  blocked: "Notifications are blocked for TripMate on this device. To allow them:",
  "add-to-home": "On iPhone and iPad, alerts work once TripMate is on your Home Screen:",
  "old-iphone": "This version of iOS can't show alerts from TripMate:",
  unsupported: "This browser can't show alerts. The bell still keeps everything.",
};

/** The switch for alerts on this device, a test, and what to do where they can't work. */
export function DeviceAlerts({ guest }: { guest?: boolean }) {
  const { setup, on, known } = useDeviceAlerts();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const label = useId();

  const run = async (job: () => Promise<string | null>, done: string) => {
    setBusy(true);
    setSaid({ text: "One moment." });
    const wrong = await job().catch(() => "That didn't work. Try again in a moment.");
    setBusy(false);
    window.dispatchEvent(new Event("tripmate-alerts"));
    // The steps for a block are already on screen.
    if (wrong) setSaid(alertSetup() === "blocked" ? undefined : { text: wrong, bad: true });
    else setSaid(done ? { text: done } : undefined);
  };

  return (
    <div className="alerts" data-testid="device-alerts" data-setup={setup}>
      {setup === "ready" ? (
        <>
          <div className="alerts-row">
            <span id={label} className="font-semibold">
              Alerts on this device
            </span>
            <Switch
              checked={!!on}
              disabled={busy || !known}
              onCheckedChange={(next) =>
                void run(next ? turnOnNotifications : turnOffNotifications, "")
              }
              aria-labelledby={label}
              data-testid="alerts-switch"
            />
          </div>
          <p className="alerts-note">
            {isDesktopApp()
              ? "They show while TripMate is running, even behind other windows. To get them when it's closed, turn them on in Chrome, Edge or your phone too."
              : "They reach you even when TripMate is closed."}{" "}
            Between 8am and 8pm, with no prices or plans on your lock screen.
          </p>
          {on && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void run(
                  sendTestNotification,
                  "Sent. If nothing shows in a few seconds, check Do Not Disturb and your device's notification settings.",
                )
              }
              data-testid="alerts-test"
            >
              Send me a test notification
            </button>
          )}
        </>
      ) : (
        <>
          <p>{WHY[setup]}</p>
          <ol className="alerts-steps">
            {alertHelp(setup).map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {guest && setup === "add-to-home" && (
            <p className="alerts-note">
              The new icon won't know you as a guest. Save your place with an account first.
            </p>
          )}
        </>
      )}
      <p role={said?.bad ? "alert" : "status"} className="alerts-said">
        {said?.text}
      </p>
    </div>
  );
}
