import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { RoomLoading, RoomNotice } from "@/components/room/RoomParts";
import { useGuestRoom } from "@/hooks/useGuestRoom";
import { useAuthStore } from "@/store";

/** A room guest has no home, planner or profile: only the trip they joined last. */
export default function GuestHome() {
  const [, navigate] = useLocation();
  const { data, room, error, refetch } = useGuestRoom();

  useEffect(() => {
    if (room) navigate(`/app/trips/${room.id}`, { replace: true });
  }, [room, navigate]);

  // On no trip any more: the server ends the visit, and they start fresh.
  const gone = Boolean(data) && !room;
  useEffect(() => {
    if (gone) void useAuthStore.getState().checkSession();
  }, [gone]);

  if (error) {
    return (
      <RoomNotice
        testId="guest-home-error"
        title={navigator.onLine ? "Your room didn't load" : "You're offline"}
        body="Your votes are safe. Check your connection and try again."
        action={
          <button type="button" className="btn btn-main" onClick={() => void refetch()}>
            Try again
          </button>
        }
      />
    );
  }
  if (gone) {
    return (
      <RoomNotice
        testId="guest-no-room"
        title="You're not on a trip"
        body="You left, were removed, or the trip was deleted. To join a trip, open the invite link your friend sends you."
        action={
          <Link href="/" className="btn btn-main">
            Go to TripMate
          </Link>
        }
      />
    );
  }
  return <RoomLoading testId="guest-home" label="Opening your room" />;
}
