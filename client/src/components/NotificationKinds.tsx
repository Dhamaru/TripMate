import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { apiRequestJson } from "@/lib/queryClient";
import { NOTIFICATION_TYPES } from "@shared/constants";
import type { User } from "@shared/schema";

const ME = ["/api/v1/auth/user"];
type Kind = (typeof NOTIFICATION_TYPES)[number];

/** A tick for each kind of notification. `only` leaves out the ones this person never gets. */
export function NotificationKinds({ only }: { only?: readonly string[] }) {
  const queryClient = useQueryClient();
  const { data } = useQuery<User>({ queryKey: ME });
  const [failed, setFailed] = useState(false);
  const off = data?.mutedNotificationTypes ?? [];

  const save = (mutedNotificationTypes: string[]) =>
    queryClient.setQueryData(ME, (me: User | undefined) => me && { ...me, mutedNotificationTypes });

  const change = async (type: Kind["value"], on: boolean) => {
    setFailed(false);
    save(on ? off.filter((t) => t !== type) : [...off, type]);
    try {
      const saved = await apiRequestJson<{ mutedNotificationTypes: string[] }>(
        "PUT",
        "/api/v1/notifications/kinds",
        { type, on },
      );
      save(saved.mutedNotificationTypes);
    } catch {
      setFailed(true);
      void queryClient.invalidateQueries({ queryKey: ME });
    }
  };

  return (
    <>
      {NOTIFICATION_TYPES.filter((t) => !only || only.includes(t.value)).map((t) => (
        <label key={t.value} className="flex min-h-11 cursor-pointer items-center gap-3">
          <Checkbox
            checked={!off.includes(t.value)}
            disabled={!data}
            onCheckedChange={(on) => void change(t.value, on === true)}
            data-testid={`notify-${t.value}`}
          />
          {t.label}
        </label>
      ))}
      {failed && <p role="alert">That didn't save. Try again in a moment.</p>}
    </>
  );
}
