import { FRIEND_NOTIFICATION_TYPES } from "@shared/constants";
import { DeviceAlerts, useDeviceAlerts } from "@/components/DeviceAlerts";
import { NotificationKinds } from "@/components/NotificationKinds";

/** A guest has no profile or bell, so their notification settings are in the room. */
export function GuestNotifications() {
  const { on } = useDeviceAlerts();
  return (
    <details className="guest-notify" data-testid="guest-notifications">
      <summary>Notifications</summary>
      <DeviceAlerts guest />
      {on && <NotificationKinds only={FRIEND_NOTIFICATION_TYPES} />}
    </details>
  );
}
