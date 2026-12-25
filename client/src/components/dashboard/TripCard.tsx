import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Trash2 } from "lucide-react";
import { TripStatusBadge } from "@/components/trip/TripStatusBadge";
import { tripDates } from "@/components/room/RoomParts";
import { useTripStore } from "../../store";
import "./trips.css";

interface TripCardProps {
  trip: {
    id?: string;
    _id?: unknown;
    destination: string;
    startDate?: Date | string;
    endDate?: Date | string;
    days?: number;
    travelStyle?: string;
    transportMode?: string;
    groupSize?: number;
    status?: string;
  };
  /** Name and dates only, for the short list on Home. */
  brief?: boolean;
}

/** One trip as a line on the board: where, when, then the details. */
export function TripCard({ trip, brief }: TripCardProps) {
  const { deleteTrip } = useTripStore();
  const [armed, setArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const id = trip.id ?? (trip._id != null ? String(trip._id) : "");
  const [place, ...region] = trip.destination.split(",").map((s) => s.trim());

  // There's no undo, so deleting takes a second tap within 4 seconds.
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  const remove = async () => {
    if (!armed) return setArmed(true);
    if (!id) return;
    setDeleting(true);
    await deleteTrip(id);
    setDeleting(false);
  };

  return (
    <article className="trip-line">
      <Link href={`/app/trips/${id}`} className="trip-link">
        <h3>{place}</h3>
        <p>
          {tripDates(trip.days, trip.startDate, trip.endDate) || "No dates yet"}
          {region.length > 0 && !brief && <span className="trip-region">{region.join(", ")}</span>}
        </p>
      </Link>
      {!brief && (
        <>
          <div className="trip-facts">
            <TripStatusBadge status={trip.status} />
            {trip.groupSize != null && (
              <span>
                <b>{trip.groupSize}</b> {trip.groupSize === 1 ? "person" : "people"}
              </span>
            )}
            {trip.travelStyle && <span className="inline-block first-letter:uppercase">{trip.travelStyle}</span>}
            {trip.transportMode && (
              <span>{trip.transportMode === "RoadTrip" ? "Road trip" : trip.transportMode}</span>
            )}
          </div>
          <button
            type="button"
            className={`btn btn-sm trip-delete${armed ? " btn-main" : " btn-ghost btn-icon"}`}
            onClick={() => void remove()}
            disabled={deleting}
            aria-label={armed ? "Confirm delete trip" : `Delete trip to ${trip.destination}`}
          >
            {armed ? "Delete?" : <Trash2 aria-hidden />}
          </button>
        </>
      )}
    </article>
  );
}
