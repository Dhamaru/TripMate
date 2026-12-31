/** What the service worker keeps a copy of, so it still opens without a connection. */
export const OFFLINE_CACHE = "trips-api-cache";
export const keptOffline = (path: string) =>
  /^\/api\/v1\/(trips|packing-lists|journal(?!\/photo))(\/|$)/.test(path);
