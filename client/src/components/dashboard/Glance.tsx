import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { PlaceFacts } from "@/components/trip/PlaceFacts";
import { usePlaceFacts } from "@/hooks/usePlaceFacts";
import { useToast } from "@/hooks/use-toast";
import { apiRequestJson } from "@/lib/queryClient";
import type { PackingList } from "@shared/schema";
import type { Trip } from "@/types/api.types";

/** The next trip in one look: the place, then the tools that go with it. */
export function Glance({ trip, isOwner }: { trip: Trip; isOwner: boolean }) {
  const id = String(trip.id || trip._id);
  const facts = usePlaceFacts(trip.destination);
  const { data: lists } = useQuery<PackingList[]>({ queryKey: ["/api/v1/packing-lists"] });
  const items = (Array.isArray(lists) ? lists : [])
    .filter((l) => String(l.tripId ?? "") === id)
    .flatMap((l) => l.items ?? []);
  const packed = items.filter((i) => i.packed).length;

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
    <section className="glance" data-testid="glance">
      <h2>At a glance</h2>
      <PlaceFacts facts={facts} />
      <ul className="glance-tools">
        <li>
          <Link href={`/app/packing?tripId=${id}`} className="btn" data-testid="glance-packing">
            {items.length ? `Packing: ${packed} of ${items.length}` : "Start packing"}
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
        {isOwner && (
          <li>
            <button
              type="button"
              className="btn"
              disabled={invite.isPending}
              onClick={() => invite.mutate()}
              data-testid="glance-invite"
            >
              {invite.isPending ? "Getting the link" : "Copy invite link"}
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
