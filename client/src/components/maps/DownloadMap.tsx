import { useEffect } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { formatBytes } from "@/lib/offlineTiles";
import { mapDays } from "@/lib/mapStops";
import { areaId, savedStops, stopsMoved, useSavedMaps, type SavedMap } from "@/lib/savedMaps";
import { useAuthStore } from "@/store";

export const NOT_OFFLINE = "Directions, traffic and search need a connection.";

export const savedOn = (map: SavedMap) =>
  `Saved ${new Date(map.savedAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}, ${formatBytes(map.bytes)}`;

/** How far a download has got, and the way out of it. */
export function DownloadProgress() {
  const busy = useSavedMaps((s) => s.busy);
  const cancel = useSavedMaps((s) => s.cancel);
  if (!busy) return null;
  const percent = busy.total ? Math.floor((busy.done / busy.total) * 100) : 0;
  return (
    <div className="grid gap-2" data-testid="map-progress">
      <div
        className="meter"
        role="progressbar"
        aria-label="Downloading the map"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <p>
          {percent}%, {formatBytes(busy.bytes)} so far
        </p>
        <Button size="sm" variant="outline" onClick={cancel} data-testid="button-cancel-map">
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Starts a download and says how it ended. */
function useDownload() {
  const { toast } = useToast();
  const download = useSavedMaps((s) => s.download);
  return async (what: Parameters<typeof download>[0]) => {
    try {
      if (await download(what)) toast({ title: `Your map of ${what.name} works offline now` });
    } catch (e: any) {
      toast({ title: "Map not downloaded", description: e?.message, variant: "destructive" });
    }
  };
}

/** Saves the area around a place someone looked up, near the top of Tools > Maps. */
export function DownloadArea({
  place,
}: {
  place: { name: string; lat: number; lon: number } | null;
}) {
  const online = useOnlineStatus();
  const userId = useAuthStore((s) => s.user?.id);
  const { maps, busy } = useSavedMaps();
  const start = useDownload();
  const mine = maps.filter((m) => m.userId === userId);
  const id = place && areaId(place);
  const saved = mine.find((m) => m.tripId === id);

  return (
    <section className="maps-area" aria-labelledby="maps-area-title" data-testid="offline-area">
      <h2 id="maps-area-title">Offline maps</h2>
      {id && busy?.tripId === id ? (
        <DownloadProgress />
      ) : (
        <>
          <p>
            {!online
              ? "You're offline. Maps you've saved still open."
              : saved
                ? `${saved.name}: ${savedOn(saved).replace("Saved", "saved")}.`
                : place
                  ? `Keep the 5 km around ${place.name} on this device, for when there's no signal. Never more than 50 MB.`
                  : "Search for a place, then download the area around it for when there's no signal."}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
            {saved ? (
              <Link href={`/app/maps/downloaded?trip=${id}`} className="btn">
                Open
              </Link>
            ) : (
              place &&
              id && (
                <Button
                  onClick={() =>
                    start({ id, name: place.name, stops: [{ ...place, day: 0 }], area: true })
                  }
                  disabled={!online || !!busy}
                  data-testid="button-download-area"
                >
                  Download this area
                </Button>
              )
            )}
            <Link href="/app/maps/downloaded" className="link" data-testid="link-saved-maps">
              {mine.length ? `Saved maps (${mine.length})` : "Saved maps"}
            </Link>
          </div>
          {busy && <p>Another map is downloading. This one can go next.</p>}
        </>
      )}
    </section>
  );
}

/** Saves the area around this trip's stops, on the trip's own Map tab. */
export function DownloadMap({
  tripId,
  name,
  itinerary,
  startDate,
}: {
  tripId: string;
  name: string;
  itinerary: unknown;
  startDate?: string | Date;
}) {
  const online = useOnlineStatus();
  const userId = useAuthStore((s) => s.user?.id);
  const { maps, busy, retime } = useSavedMaps();
  const save = useDownload();
  const stops = savedStops(itinerary);
  const saved = maps.find((m) => m.tripId === tripId && m.userId === userId);
  const moved = saved && stops.length > 0 && stopsMoved(saved.stops, stops);

  // Same places at new times: the saved list and numbers follow, with nothing to download.
  const days = JSON.stringify(mapDays(itinerary, startDate));
  const stale = !!saved && !moved && stops.length > 0 && JSON.stringify(saved.days) !== days;
  useEffect(() => {
    if (stale) retime(tripId, JSON.parse(days));
  }, [stale, days, retime, tripId]);

  return (
    <section
      className="mt-8 grid max-w-xl gap-3 border-t border-border pt-5"
      data-testid="offline-map"
    >
      <h3>Use this map offline</h3>
      {busy?.tripId === tripId ? (
        <DownloadProgress />
      ) : !stops.length && !saved ? (
        <p className="text-muted-foreground">
          Add a stop that has a location, then you can download the area around it.
        </p>
      ) : (
        <>
          <p>
            {saved
              ? `${savedOn(saved)}.${moved ? " Your stops have changed since." : !stops.length ? " The stops on it are no longer in your plan." : ""}`
              : "Streets and places around your stops, kept on this device. Usually 5 to 30 MB, never more than 50."}
          </p>
          <div className="flex flex-wrap gap-2.5">
            {saved && (
              <Link href={`/app/maps/downloaded?trip=${tripId}`} className="btn">
                Open
              </Link>
            )}
            {(!saved || moved) && (
              <Button
                variant="outline"
                onClick={() => save({ id: tripId, name, stops, days: JSON.parse(days) })}
                disabled={!online || !!busy}
                data-testid="button-download-map"
              >
                {saved ? "Update" : "Download for offline"}
              </Button>
            )}
          </div>
          {!online && !saved && <p>You're offline. Downloading needs a connection.</p>}
          {busy && <p>Another map is downloading. This one can go next.</p>}
        </>
      )}
      <p className="text-muted-foreground">{NOT_OFFLINE}</p>
    </section>
  );
}
