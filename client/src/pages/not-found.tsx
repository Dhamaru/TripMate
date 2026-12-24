import { Link } from "wouter";
import { RoomNotice } from "@/components/room/RoomParts";
import { useAuth } from "@/hooks/useAuth";

export default function NotFound() {
  const { isAuthenticated } = useAuth();
  return (
    <RoomNotice
      plain
      testId="not-found"
      title="Wrong turn"
      body="This page doesn't exist, or it has moved."
      action={
        <Link href={isAuthenticated ? "/app/home" : "/"} className="btn btn-main">
          Back to TripMate
        </Link>
      }
    />
  );
}
