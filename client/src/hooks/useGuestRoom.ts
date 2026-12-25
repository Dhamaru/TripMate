import { useQuery } from "@tanstack/react-query";
import { apiRequestJson } from "@/lib/queryClient";

const joinedAt = (trip: any) =>
  Date.parse(trip.collaborators?.find((c: any) => c.isSelf)?.joinedAt) || 0;

/** A room guest's trip: the one asked for if they're on it, or the one they joined last. */
export function useGuestRoom({ id, enabled = true }: { id?: string; enabled?: boolean } = {}) {
  const query = useQuery<any[]>({
    queryKey: ["guest-rooms"],
    queryFn: () => apiRequestJson("GET", "/api/v1/trips"),
    staleTime: 0,
    enabled,
  });
  const rooms = query.data && [...query.data].sort((a, b) => joinedAt(b) - joinedAt(a));
  return { ...query, room: rooms?.find((t) => t.id === id) ?? rooms?.[0] };
}
