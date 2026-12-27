import { useEffect } from "react";

/** Keeps the screen on while `on`, where the browser can. Low battery or an old browser may say no. */
export function useKeepAwake(on: boolean) {
  useEffect(() => {
    if (!on || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const hold = async () => {
      // The browser lets go whenever you leave the tab, so take it again on return.
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      const got = await navigator.wakeLock.request("screen").catch(() => null);
      if (done) void got?.release();
      else lock = got;
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [on]);
}
