import { useEffect, useState } from "react";

export interface LiveCoords {
  lat: number;
  lon: number;
  /** Metres either way. */
  accuracy?: number;
  /** Metres a second, when the device knows. */
  speed?: number | null;
}

/**
 * Where you are, followed while `enabled` is true and at no other time: turning it
 * off or leaving the page stops the GPS. `error` is the browser's own, for
 * geolocationMessage.ts to put in words; it clears when a position comes in.
 */
export function useLiveLocation(enabled: boolean): {
  coords: LiveCoords | null;
  error: Pick<GeolocationPositionError, "code"> | null;
} {
  const [coords, setCoords] = useState<LiveCoords | null>(null);
  const [error, setError] = useState<Pick<GeolocationPositionError, "code"> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    setError(null);
    if (!navigator.geolocation) {
      setError({ code: 2 });
      return;
    }
    const id = navigator.geolocation.watchPosition(
      ({ coords: c }) => {
        setError(null);
        setCoords({ lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, speed: c.speed });
      },
      setError,
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      // Next time starts afresh, not from wherever you were last.
      setCoords(null);
    };
  }, [enabled]);

  return { coords, error };
}
