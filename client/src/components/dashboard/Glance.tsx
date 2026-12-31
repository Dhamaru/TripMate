import { Failed } from "@/components/page/PageParts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { PlaceFacts } from "@/components/trip/PlaceFacts";
import { usePlaceFacts } from "@/hooks/usePlaceFacts";
import { useTripFx } from "@/hooks/useTripFx";
import { useToast } from "@/hooks/use-toast";
import { apiRequestJson } from "@/lib/queryClient";
import { notIncluded, tripMoney } from "@shared/tripMoney";
import { cityToday } from "@shared/places";
import type { PackingList } from "@shared/schema";
import type { Trip } from "@/types/api.types";

/** The next trip in one look: the place, then the tools that go with it. */
export function Glance({ trip }: { trip: Trip }) {
  const id = String(trip.id || trip._id);
  const facts = usePlaceFacts(cityToday(trip));
  const {
    data: lists,
    isError: listsFailed,
    refetch: loadLists,
  } = useQuery<PackingList[]>({ queryKey: ["/api/v1/packing-lists"] });
  const items = (Array.isArray(lists) ? lists : [])
    .filter((l) => String(l.tripId ?? "") === id)
    .flatMap((l) => l.items ?? []);
  const packed = items.filter((i) => i.packed).length;

  const fx = useTripFx(trip.destination, trip.currency);
  const money = tripMoney(trip, fx.rates);
  const { budget, left } = money;

  return (
    <section className="glance" data-testid="glance">
      <h2>At a glance</h2>
      <PlaceFacts
        facts={facts}
        budget={
          budget > 0 && (
            <>
              <Link href={`/app/trips/${id}?tab=budget`}>
                {left === null ? fx.main(budget) : `${fx.main(left)} ${left < 0 ? "over" : "left"}`}
              </Link>
              {fx.rate > 0 && <small>{fx.beside(left ?? budget)}</small>}
              <small>
                {fx.both(money.estimated)} estimated, {fx.both(money.paid)} spent
                {left === null ? `. ${notIncluded(money)}` : ` of ${fx.both(budget)}`}
              </small>
            </>
          )
        }
      />
      {facts.weatherFailed && (
        <Failed what="The weather" onRetry={facts.retryWeather} testId="glance-weather-failed" />
      )}
      {listsFailed && !lists && (
        <Failed what="Your packing list" onRetry={loadLists} testId="glance-packing-failed" />
      )}
      <ul className="glance-tools">
        <li>
          <Link href={`/app/packing?tripId=${id}`} className="btn" data-testid="glance-packing">
            {items.length
              ? `Packing: ${packed} of ${items.length}`
              : lists
                ? "Start packing"
                : "Packing"}
          </Link>
        </li>
        <li>
          <Link href="/app/maps" className="btn">
            Maps
          </Link>
        </li>
        <li>
          <Link href="/app/journal" className="btn">
            Journal
          </Link>
        </li>
      </ul>
    </section>
  );
}

/** Copies the link friends join with. Only the organiser can hand it out. */
export function InviteButton({ tripId: id }: { tripId: string }) {
  const { toast } = useToast();
  const invite = useMutation({
    mutationFn: () =>
      apiRequestJson<{ inviteToken: string }>("POST", `/api/v1/trips/${id}/invite`, {
        rotate: false,
      }),
    onSuccess: async ({ inviteToken }) => {
      const url = `${window.location.origin}/join/${inviteToken}`;
      // Some browsers refuse to copy; then the link itself is what they need.
      const copied = await navigator.clipboard?.writeText(url).then(
        () => true,
        () => false,
      );
      toast(
        copied
          ? { title: "Invite link copied", description: "Paste it in your group chat." }
          : { title: "Your invite link", description: url },
      );
    },
    onError: (err: Error) =>
      toast({
        title: "We couldn't get the link",
        description: err.message || "Please try again.",
        variant: "destructive",
      }),
  });

  return (
    <button
      type="button"
      className="btn btn-main"
      disabled={invite.isPending}
      onClick={() => invite.mutate()}
      data-testid="glance-invite"
    >
      {invite.isPending ? "Getting the link" : "Copy invite link"}
    </button>
  );
}
