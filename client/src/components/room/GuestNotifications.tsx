import { useEffect, useState } from "react";
import { FRIEND_NOTIFICATION_TYPES } from "@shared/constants";
import { NotificationKinds } from "@/components/NotificationKinds";
import { Switch } from "@/components/ui/switch";
import {
  isDesktopApp,
  isPushSupported,
  notificationsOn,
  turnOffNotifications,
  turnOnNotifications,
} from "@/lib/push";

/** A guest has no profile or bell, so their notification settings are in the room. */
export function GuestNotifications() {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) void notificationsOn().then(setOn);
  }, [open]);

  if (!isPushSupported() && !isDesktopApp()) return null;

  const change = async (next: boolean) => {
    setBusy(true);
    setProblem("");
    const wrong = await (next ? turnOnNotifications() : turnOffNotifications()).catch(
      () => "That didn't change. Try again in a moment.",
    );
    setBusy(false);
    if (wrong) setProblem(wrong);
    else setOn(next);
  };

  return (
    <details
      className="guest-notify"
      onToggle={(e) => setOpen(e.currentTarget.open)}
      data-testid="guest-notifications"
    >
      <summary>Notifications</summary>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
        On this device
        <Switch
          checked={on}
          disabled={busy}
          onCheckedChange={(next) => void change(next)}
          data-testid="guest-notify-switch"
        />
      </label>
      {problem && (
        <p className="room-error" role="alert">
          {problem}
        </p>
      )}
      {on && <NotificationKinds only={FRIEND_NOTIFICATION_TYPES} />}
    </details>
  );
}
