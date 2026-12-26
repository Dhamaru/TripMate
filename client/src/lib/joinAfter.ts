// "Log in" or "Sign up" on an invite: remembered in this tab, through Google and
// back, so they return to the same link and join as that account. Kept here and
// not in the address, or a crafted link could join someone to a trip by itself.
const KEY = "tripmate-join-after";
const FOR_MS = 30 * 60 * 1000;

export function joinAfter(token: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ token, at: Date.now() }));
  } catch {
    /* no storage: they come back to the link and tap "I'm in" */
  }
}

export function joinWaiting(): string | null {
  try {
    const { token, at } = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
    return token && Date.now() - at < FOR_MS ? String(token) : null;
  } catch {
    return null;
  }
}

export function joinDone() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing was kept */
  }
}
