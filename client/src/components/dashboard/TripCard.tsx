import { useState } from "react";
import { Link } from "wouter";
import { MoreHorizontal } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TripStatusBadge } from "@/components/trip/TripStatusBadge";
import { PhotoCredit, tripDates } from "@/components/room/RoomParts";
import { useToast } from "@/hooks/use-toast";
import { apiRequestJson, invalidateTrips } from "@/lib/queryClient";
import { useTripPhoto } from "@/lib/tripPhoto";
import { useAuthStore } from "../../store";
import type { ImageCredit } from "@/types/api.types";
import "./trips.css";

export interface CardTrip {
  id?: string;
  _id?: unknown;
  userId?: unknown;
  destination: string;
  startDate?: Date | string;
  endDate?: Date | string;
  days?: number;
  groupSize?: number | string;
  status?: string;
  collaborators?: unknown[];
  imageUrl?: string;
  imageCaption?: string;
  imageCredit?: ImageCredit;
}

const idOf = (trip: CardTrip) => trip.id ?? (trip._id != null ? String(trip._id) : "");
const datesOf = (trip: CardTrip) =>
  tripDates(trip.days, trip.startDate, trip.endDate) || "No dates yet";

/** The one thing to do next on a trip. */
export function nextStep(trip: CardTrip, isOwner: boolean, today = new Date()) {
  const open = { label: "Open plan", href: `/app/trips/${idOf(trip)}` };
  const end = trip.endDate || trip.startDate;
  const over =
    trip.status === "completed" || (!!end && new Date(end) < today && !sameDay(end, today));
  if (!isOwner || over) return open;
  // Someone who said they're going alone has nobody to invite.
  if (Number(trip.groupSize) !== 1 && !trip.collaborators?.length) {
    return { label: "Invite friends", href: `${open.href}?invite=1` };
  }
  if (!trip.startDate) return { label: "Add dates", href: `${open.href}?edit=1` };
  return open;
}

const sameDay = (a: Date | string, b: Date) =>
  new Date(a).toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

/** A trip as one line: the short list on Home. */
export function TripLine({ trip }: { trip: CardTrip }) {
  return (
    <article className="trip-line">
      <Link href={`/app/trips/${idOf(trip)}`} className="trip-link">
        <h3>{trip.destination.split(",")[0].trim()}</h3>
        <p>{datesOf(trip)}</p>
      </Link>
    </article>
  );
}

/** The biggest a place name can be, in cqi, and still fit the card on however many lines suit it. */
export function posterSize(place: string) {
  const words = place.split(/\s+/).filter(Boolean);
  let best = 0;
  for (let from = 0; from < words.length; from++) {
    for (let to = from; to < words.length; to++) {
      // Try every line length the words can make, breaking as the browser does.
      const width = words.slice(from, to + 1).join(" ").length;
      if (words.some((w) => w.length > width)) continue;
      let lines = 1;
      let used = 0;
      for (const { length } of words) {
        if (used && used + 1 + length > width) {
          lines++;
          used = length;
        } else used += (used && 1) + length;
      }
      best = Math.max(best, Math.min(50 / lines, 300 / width));
    }
  }
  return best;
}

/** A trip on Your trips: its photo, when it is, and the next thing to do. */
export function TripCard({ trip }: { trip: CardTrip }) {
  const { user } = useAuthStore();
  const { toast } = useToast();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { photo, onError } = useTripPhoto(trip.destination, trip);
  const id = idOf(trip);
  const isOwner = String(trip.userId) === String((user as { id?: string } | null)?.id);
  const [place, ...region] = trip.destination.split(",").map((s) => s.trim());
  const step = nextStep(trip, isOwner);

  const remove = async () => {
    setDeleting(true);
    try {
      await apiRequestJson("DELETE", `/api/v1/trips/${id}`);
      await invalidateTrips();
      toast({ title: `${place} is deleted` });
    } catch {
      toast({
        title: "That trip wasn't deleted",
        description: "It's still here. Check your connection and try again.",
        variant: "destructive",
      });
      setDeleting(false);
    }
  };

  return (
    <article className="trip-card" aria-busy={deleting} data-testid={`trip-card-${id}`}>
      <div
        className={`trip-photo lit${photo ? "" : " poster"}`}
        style={photo ? undefined : { ["--name" as string]: `${posterSize(place)}cqi` }}
      >
        {photo && (
          <img
            src={photo.sm}
            alt={photo.alt}
            loading="lazy"
            style={{ objectPosition: photo.focus }}
            onError={onError}
          />
        )}
        <Link href={`/app/trips/${id}`} className="trip-link">
          <h3>{place}</h3>
          {region.length > 0 && <p>{region.join(", ")}</p>}
        </Link>
      </div>
      <div className="trip-card-foot">
        <p className="font-semibold">{datesOf(trip)}</p>
        <TripStatusBadge status={trip.status} />
        <div className="trip-card-do">
          <Link href={step.href} className="btn" data-testid="trip-next-step">
            {step.label}
          </Link>
          {isOwner && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label={`More for ${place}`}
                  disabled={deleting}
                >
                  <MoreHorizontal aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setAsking(true)}>Delete trip</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {photo && <PhotoCredit photo={photo} />}

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your {place} trip?</AlertDialogTitle>
            <AlertDialogDescription>
              The plan, votes and expenses go for good
              {trip.collaborators?.length ? ", and everyone you invited loses it too" : ""}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="button-confirm-delete">
              Delete trip
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
