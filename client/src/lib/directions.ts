/** Google Maps directions to a point, or to whatever was typed. Opens the app on phones. */
export function directionsUrl(to: { lat: number; lon: number } | string) {
  const destination = typeof to === "string" ? to.trim() : `${to.lat},${to.lon}`;
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination })}`;
}
