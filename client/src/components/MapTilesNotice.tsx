import { useCallback, useState } from "react";
import type { MapPictures } from "@/lib/leafletMap";
import { Button } from "@/components/ui/button";

/** Says so when no map picture could load, instead of leaving an empty box. */
export function useMapTilesNotice() {
  const [failed, setFailed] = useState<MapPictures | null>(null);

  const watchTiles = useCallback((layer: MapPictures) => {
    let loaded = 0;
    setFailed(null);
    layer.on("tileload", () => {
      loaded++;
      setFailed(null);
    });
    // A gap at the edge of a working map isn't worth a message.
    layer.on("tileerror", () => {
      if (!loaded) setFailed(layer);
    });
  }, []);

  const notice = failed && (
    <div className="map-failed" role="status" data-testid="map-tiles-failed">
      <p>The map didn't load. Check your connection.</p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setFailed(null);
          failed.redraw();
        }}
      >
        Try again
      </Button>
    </div>
  );

  return { watchTiles, notice };
}
