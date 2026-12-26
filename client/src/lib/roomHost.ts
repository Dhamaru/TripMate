// The guest view of a trip leaves out who owns it, but the invite preview
// names them. Keep that name on this device so the room can show the host.
const key = (tripId: string) => `tripmate-room-host:${tripId}`;

export function rememberHost(tripId: string, name?: string) {
  if (!name || name === "Guest") return;
  try {
    localStorage.setItem(key(tripId), name);
  } catch {
    /* private mode: the room just won't name the host */
  }
}

export function forgetHost(tripId: string) {
  try {
    localStorage.removeItem(key(tripId));
  } catch {
    /* private mode: nothing was kept */
  }
}

export function recallHost(tripId: string): string {
  try {
    return localStorage.getItem(key(tripId)) || "";
  } catch {
    return "";
  }
}
