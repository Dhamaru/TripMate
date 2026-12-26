/**
 * Where someone lands once they're in: the page that sent them to sign in, the
 * planner if they'd already named a place, otherwise Home. Only same-site /app
 * and invite paths are followed, so the link can't send anyone elsewhere.
 */
export function afterAuth(search = window.location.search): string {
  const params = new URLSearchParams(search);
  const to = params.get("returnTo") || "";
  if (to.startsWith("/app/") || /^\/join\/[\w-]+$/.test(to)) return to;
  const destination = params.get("destination")?.trim();
  return destination ? `/app/planner?destination=${encodeURIComponent(destination)}` : "/app/home";
}
