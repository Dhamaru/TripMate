import { useEffect, useRef } from "react";

/**
 * Ask before leaving the page while `active`: closing the tab, a link or button
 * inside the app, and the back button. Returns a function that turns it off,
 * for the moment the work is saved and the app moves on by itself.
 */
export function useLeaveGuard(active: boolean, message: string) {
  const off = useRef(false);
  useEffect(() => {
    if (!active) return;
    off.current = false;
    const stay = () => !off.current && !window.confirm(message);

    const onUnload = (e: BeforeUnloadEvent) => {
      if (off.current) return;
      e.preventDefault();
      e.returnValue = "";
    };

    // wouter has no way to block a move, but every move goes through pushState.
    const push = history.pushState;
    history.pushState = function (this: History, ...args: Parameters<History["pushState"]>) {
      const to = args[2] ? new URL(String(args[2]), location.href).pathname : location.pathname;
      if (to !== location.pathname && stay()) return;
      push.apply(this, args);
    };

    // By now the address has already changed, so staying means going forward again.
    let returning = false;
    const onPop = (e: PopStateEvent) => {
      if (returning) {
        returning = false;
        e.stopImmediatePropagation();
      } else if (stay()) {
        returning = true;
        e.stopImmediatePropagation();
        history.go(1);
      }
    };

    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("popstate", onPop, true);
    return () => {
      history.pushState = push;
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("popstate", onPop, true);
    };
  }, [active, message]);

  return () => {
    off.current = true;
  };
}
