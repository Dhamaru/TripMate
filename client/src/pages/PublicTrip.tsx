import { cityLine, hasCities, routeLine, type Place } from "@shared/places";
import { tripStyleName } from "@shared/tripStyles";
import { Empty } from "@/components/page/PageParts";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import {
  DayName,
  Room,
  RoomLoading,
  RoomNotice,
  SpotTime,
  Stage,
  dayDate,
  sortByTime,
  tripDates,
} from "@/components/room/RoomParts";
import { useTripPhoto } from "@/lib/tripPhoto";
import type { ImageCredit } from "@/types/api.types";

// Read-only copy behind a share link: no account, no edit controls. The server
// allowlists what it sends (see trips.controller.ts).
interface PublicTrip {
  destination: string;
  places?: Place[];
  days: number;
  startDate?: string;
  endDate?: string;
  groupSize: number;
  travelStyle: string;
  imageUrl?: string;
  imageCaption?: string;
  imageCredit?: ImageCredit;
  itinerary?: Array<{
    day?: number;
    dayIndex?: number;
    activities: Array<{ id?: string; title?: string; placeName?: string; time?: string }>;
  }>;
}

export default function PublicTripPage() {
  const { shareId } = useParams<{ shareId: string }>();
  const {
    data: trip,
    isLoading,
    error,
    refetch,
  } = useQuery<PublicTrip>({
    queryKey: [`/api/v1/trips/public/${shareId}`],
    retry: false,
  });

  const image = useTripPhoto(trip?.destination, trip);

  if (isLoading) return <RoomLoading label="Opening the trip" testId="shared-loading" />;
  if (error && (error as any)?.status !== 404) {
    return (
      <RoomNotice
        plain
        testId="shared-error"
        title="This trip didn't load"
        body="Check your connection and try again."
        action={
          <button type="button" onClick={() => refetch()} className="btn btn-main">
            Try again
          </button>
        }
      />
    );
  }
  if (!trip) {
    return (
      <RoomNotice
        plain
        testId="shared-missing"
        title="Trip not found"
        body="This link is wrong, or the trip is no longer shared."
        action={
          <Link href="/" className="btn btn-main">
            Go to TripMate
          </Link>
        }
      />
    );
  }

  const group = trip.groupSize === 1 ? "Going solo" : `${trip.groupSize} travellers`;
  return (
    <Room data-testid="shared-trip">
      <Stage destination={trip.destination} image={image}>
        <p className="stage-line">
          {tripDates(trip.days, trip.startDate, trip.endDate)}
          {hasCities(trip) && <span data-testid="trip-route">{routeLine(trip)}</span>}
          <span>
            {group}
            {trip.travelStyle ? `, ${tripStyleName(trip).toLowerCase()} trip` : ""}
          </span>
        </p>
      </Stage>
      <main className="room-main">
        <div className="plan">
          {trip.itinerary?.some((d) => d.activities?.length) ? (
            trip.itinerary.map((day, i) => {
              const index = day.day != null ? day.day - 1 : (day.dayIndex ?? i);
              return (
                <section key={i} className="plan-day">
                  <header>
                    <DayName n={index + 1} city={cityLine(trip, index)} />
                    <span className="plan-date">{dayDate(trip.startDate, index)}</span>
                  </header>
                  {day.activities?.length ? (
                    <ol>
                      {sortByTime(day.activities).map((a, j) => (
                        <li key={a.id ?? j} className="spot">
                          <SpotTime time={a.time} />
                          <div>
                            <h3>{a.title || a.placeName}</h3>
                            {a.title && a.placeName && a.placeName !== a.title && (
                              <p className="spot-place">{a.placeName}</p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="plan-empty">Nothing planned yet.</p>
                  )}
                </section>
              );
            })
          ) : (
            <Empty trail title="No plan yet" testId="shared-empty">
              Whoever shared this hasn't added any stops so far. They show up here when they do.
            </Empty>
          )}
          <div className="plan-day">
            <p>Want a trip like this with your friends?</p>
            <Link
              href={`/signup?destination=${encodeURIComponent(trip.destination)}`}
              className="btn btn-main mt-4"
            >
              Plan your own trip
            </Link>
          </div>
        </div>
      </main>
    </Room>
  );
}
