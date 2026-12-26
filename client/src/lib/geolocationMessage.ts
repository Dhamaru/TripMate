/**
 * `GeolocationPositionError.message` is whatever the browser's own
 * implementation happens to say ("User denied Geolocation", "Timeout
 * expired", etc.) — technical, occasionally alarming-sounding, and
 * inconsistent across browsers. Map the standard `.code` to plain language
 * instead of showing that string straight to the user.
 */
export function friendlyGeolocationError(error: unknown): string {
  const code = (error as GeolocationPositionError)?.code;
  switch (code) {
    case 1: // PERMISSION_DENIED
      return "Location is blocked in your browser. Search for a town instead.";
    case 2: // POSITION_UNAVAILABLE
      return "We couldn't find where you are. Search for a town instead.";
    case 3: // TIMEOUT
      return "Finding you took too long. Search for a town instead.";
    default:
      return "We couldn't find where you are. Search for a town instead.";
  }
}

/** The same, where there is no search box to fall back on. */
export function followProblem(error: Pick<GeolocationPositionError, "code">): string {
  return error.code === 1
    ? "Location is blocked for this site. Allow it in your browser's settings, then try again."
    : "There's no location signal here. Check that location is on; we'll keep trying.";
}
