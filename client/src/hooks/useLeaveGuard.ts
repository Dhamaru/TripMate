import { askFirst, type Question } from "@/lib/askFirst";
import { useEffect, useRef } from "react";

// Browsers call the window's own listeners in the order they were added, and the
// router's take the page away. So this one is added when the app loads (App.tsx
// imports this file), ahead of the router's.
let onBack: ((e: PopStateEvent) => void) | null = null;
window.addEventListener("popstate", (e) => onBack?.(e));

/**
 * Ask before leaving the page while `active`: closing the tab, a link or button
 * inside the app, and the back button. Returns a function that turns it off,
 * for the moment the work is saved and the app moves on by itself.
 */
export function useLeaveGuard(active: boolean, question: Question) {
  const off = useRef(false);
  const latest = useRef(question);
  latest.current = question;
  useEffect(() => {
    if (!active) return;
    off.current = false;
    // The move is always stopped first, then made again if they say so.
    const leave = async (go: () => void) => {
      if (!(await askFirst(latest.current))) return;
      off.current = true;
      go();
    };

    const onUnload = (e: BeforeUnloadEvent) => {
      if (off.current) return;
      e.preventDefault();
      e.returnValue = "";
    };

    // Where we are in the browser's history, for getting back here. Browsers
    // without the Navigation API are taken to have gone one step back.
    const index = (): number | undefined => (window as any).navigation?.currentEntry?.index;
    let here = index();

    // wouter has no way to block a move, but every move goes through pushState.
    const push = history.pushState;
    history.pushState = function (this: History, ...args: Parameters<History["pushState"]>) {
      const to = args[2] ? new URL(String(args[2]), location.href).pathname : location.pathname;
      const go = () => {
        push.apply(this, args);
        here = index();
      };
      if (to === location.pathname || off.current) go();
      else void leave(go);
    };

    // By now the address has already changed, so staying means going back to it.
    let returning = false;
    const onPop = (e: PopStateEvent) => {
      if (returning) {
        returning = false;
        e.stopImmediatePropagation();
      } else if (!off.current) {
        const now = index();
        const steps = here === undefined || now === undefined ? 1 : here - now;
        e.stopImmediatePropagation();
        if (!steps) return;
        returning = true;
        history.go(steps);
        void leave(() => history.go(-steps));
      }
    };

    window.addEventListener("beforeunload", onUnload);
    onBack = onPop;
    return () => {
      history.pushState = push;
      window.removeEventListener("beforeunload", onUnload);
      if (onBack === onPop) onBack = null;
    };
  }, [active]);

  return () => {
    off.current = true;
  };
}
