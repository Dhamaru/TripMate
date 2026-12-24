import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { GuestRoomView } from "@/components/trip/GuestRoomView";
import { RoomLoading, RoomNotice } from "@/components/room/RoomParts";
import { queryClient } from "@/lib/queryClient";
import { usePresence } from "@/hooks/usePresence";
import { useSocket } from "@/hooks/useSocket";
import { useTripStore } from "@/store";

/**
 * The trip page for room guests. Same data and live updates as TripDetail,
 * without downloading the map, budget and charts a guest can never open.
 */
export default function GuestRoom() {
  const { id = "" } = useParams<{ id: string }>();
  const { currentTrip, fetchTrip, isLoading, error, errorStatus } = useTripStore();
  const [deleted, setDeleted] = useState(false);
  const socketRef = useSocket();
  const { members } = usePresence(id, () => void fetchTrip(id));

  useEffect(() => {
    if (id) void fetchTrip(id);
  }, [id, fetchTrip]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !id) return;
    // Counts change in place, so a friend's vote needs no toast.
    const onMutation = ({ type }: { type: string }) => {
      if (type === "trip-deleted") setDeleted(true);
      if (type === "collaborators-updated") {
        void queryClient.invalidateQueries({ queryKey: ["trips", id, "collaborators"] });
      }
      if (/^(itinerary|trip|collaborators)-/.test(type)) void fetchTrip(id);
    };
    socket.on("trip-mutation", onMutation);
    return () => {
      socket.off("trip-mutation", onMutation);
    };
  }, [id, fetchTrip, socketRef]);

  const trip = currentTrip && String(currentTrip.id || currentTrip._id) === id ? currentTrip : null;

  if (deleted || (error && !isLoading && (errorStatus === 404 || errorStatus === 403))) {
    return (
      <RoomNotice
        testId="room-gone"
        title={deleted ? "This trip was deleted" : "You're not in this room"}
        body={
          deleted
            ? "The organiser removed it, so there's nothing left to vote on."
            : "The trip may have been deleted, or you were removed. Ask your friend for a new link."
        }
      />
    );
  }
  if (trip) return <GuestRoomView trip={trip} presenceMembers={members} />;
  if (error && !isLoading) {
    return (
      <RoomNotice
        testId="room-error"
        title={navigator.onLine ? "The room didn't load" : "You're offline"}
        body="Your votes are safe. Check your connection and try again."
        action={
          <button type="button" className="btn btn-main" onClick={() => void fetchTrip(id)}>
            Try again
          </button>
        }
      />
    );
  }
  return <RoomLoading testId="room-loading" label="Opening the room" />;
}
