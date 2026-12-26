import { lazy, Suspense } from "react";
import { Link, useSearch } from "wouter";
import { ConfirmDeleteButton } from "@/components/ConfirmDeleteButton";
import { DownloadProgress, NOT_OFFLINE, savedOn } from "@/components/maps/DownloadMap";
import { Empty, PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { refreshMap, useSavedMaps, type SavedMap } from "@/lib/savedMaps";
import { useAuthStore } from "@/store";

const SavedMapView = lazy(() => import("@/components/maps/SavedMapView"));

/** Everything here comes from the device, so it all works with no signal. */
export default function DownloadedMaps() {
  const { toast } = useToast();
  const online = useOnlineStatus();
  const userId = useAuthStore((s) => s.user?.id);
  const { maps: all, busy, remove } = useSavedMaps();
  const maps = all.filter((m) => m.userId === userId);
  const wanted = new URLSearchParams(useSearch()).get("trip");
  const shown = maps.find((m) => m.tripId === wanted);

  const update = async (map: SavedMap) => {
    try {
      if (await refreshMap(map)) toast({ title: `Your map of ${map.name} is up to date` });
    } catch (e: any) {
      toast({
        title: "Map not updated",
        description: `${e?.message} The one you have still works.`,
        variant: "destructive",
      });
    }
  };

  return (
    <div className="page">
      <PageHead title="Downloaded maps">
        These open with no signal, and so does Find my location. {NOT_OFFLINE}
      </PageHead>

      {shown && (
        <section className="mt-6" aria-label={`Map of ${shown.name}`}>
          <Suspense fallback={<Still label="Opening the map" />}>
            <SavedMapView key={shown.cache} map={shown} />
          </Suspense>
          <p className="mt-3 text-muted-foreground">
            {shown.name}.{!shown.area && " The number on each pin is the day."}
            {shown.trimmed && " Street detail stops short at the edges, to stay within 50 MB."}
          </p>
        </section>
      )}

      {maps.length === 0 && !busy ? (
        <Empty
          title="No maps yet"
          action={
            <span className="flex flex-wrap gap-2.5">
              <Link href="/app/maps" className="btn">
                Find a place
              </Link>
              <Link href="/app/trips" className="btn">
                Your trips
              </Link>
            </span>
          }
          testId="no-saved-maps"
        >
          Find a place in Maps and choose Download this area, or open a trip's Map tab and choose
          Download for offline.
        </Empty>
      ) : (
        <ul className="rows mt-6 max-w-2xl" data-testid="saved-maps">
          {maps.map((m) => (
            <li key={m.tripId} className="grid gap-3 py-4" data-testid={`saved-map-${m.tripId}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl">{m.name}</h2>
                  <p className="text-muted-foreground">{savedOn(m)}</p>
                </div>
                <ConfirmDeleteButton
                  label={`Delete the map of ${m.name}`}
                  onConfirm={() => void remove(m.tripId)}
                  testId={`button-delete-map-${m.tripId}`}
                />
              </div>
              {busy?.tripId === m.tripId ? (
                <DownloadProgress />
              ) : (
                <div className="flex flex-wrap gap-2.5">
                  {m !== shown && (
                    <Link
                      href={`/app/maps/downloaded?trip=${m.tripId}`}
                      className="btn btn-sm"
                      data-testid={`button-open-map-${m.tripId}`}
                    >
                      Open
                    </Link>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!online || !!busy}
                    onClick={() => update(m)}
                    data-testid={`button-update-map-${m.tripId}`}
                  >
                    Update
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {busy && !maps.some((m) => m.tripId === busy.tripId) && (
        <div className="mt-6 max-w-2xl">
          <DownloadProgress />
        </div>
      )}
      {maps.length > 0 && (
        <p className="mt-6 max-w-2xl text-muted-foreground">
          Maps stay on this device until you delete them or sign out. If it runs out of space, your
          browser may clear them.{!online && " Updating needs a connection."}
        </p>
      )}
    </div>
  );
}
