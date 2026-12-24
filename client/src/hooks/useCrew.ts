import { useQuery } from "@tanstack/react-query";
import type { PresenceMember } from "@/hooks/usePresence";
import { apiRequestJson } from "@/lib/queryClient";
import { recallHost } from "@/lib/roomHost";

interface Me {
  id?: string;
  name: string;
  here?: boolean;
  isOwner?: boolean;
}

/** Everyone on a trip by first name, you first. The trip itself only has ids. */
export function useCrew(tripId: string, me: Me, presence: PresenceMember[] = []) {
  const { data: members } = useQuery<any[]>({
    queryKey: ["trips", tripId, "collaborators"],
    queryFn: () => apiRequestJson("GET", `/api/v1/trips/${tripId}/collaborators`),
    enabled: Boolean(tripId),
  });
  const idOf = (c: any) => String(c.userId?.id || c.userId?._id || c.userId || "");
  const others = (members ?? []).filter((c) => !c.isSelf && idOf(c) !== String(me.id));
  const here = new Set(presence.map((m) => m.userId));
  const known = new Set([...(members ?? []).map(idOf), String(me.id)]);
  // The owner isn't in that list. If they're here now presence names them,
  // otherwise use the name from the invite this device opened.
  const owner = me.isOwner ? undefined : members && presence.find((m) => !known.has(m.userId));
  const host = me.isOwner ? "" : owner?.userName.split(/\s+/)[0] || recallHost(tripId);
  return [
    { name: me.name, here: me.here },
    ...(host ? [{ name: host, here: Boolean(owner) }] : []),
    ...others.map((c) => ({
      name: String(c.userId?.firstName || "Guest"),
      here: here.has(idOf(c)),
    })),
  ];
}
