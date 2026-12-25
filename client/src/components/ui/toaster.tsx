import { useEffect, useRef } from "react";
import { useToast } from "@/hooks/use-toast";
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast";

const GAP = 12;

/**
 * Slides the stack up (or across to the left) until it covers no control or
 * page title. When the screen has no free spot, takes the least bad one.
 */
function keepClear(stack: HTMLElement) {
  stack.style.transform = "";
  const box = stack.getBoundingClientRect();
  const header = document.querySelector(".shell-top")?.getBoundingClientRect().bottom ?? 0;
  const taken = Array.from(
    document.querySelectorAll<HTMLElement>(
      "button, a[href], input, select, textarea, h1, [role=dialog] h2",
    ),
  )
    .filter((el) => !stack.contains(el) && el.checkVisibility?.())
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 2 && r.bottom > 0 && r.top < innerHeight);
  const shifts = box.left > 0 ? [0, -box.left] : [0];
  let best = { covered: Infinity, x: 0, y: 0 };
  for (let y = 0; box.top - y > header; y += 16) {
    for (const x of shifts) {
      const covered = taken.reduce((sum, r) => {
        const w = Math.min(r.right, box.right + x) - Math.max(r.left, box.left + x);
        const h = Math.min(r.bottom, box.bottom - y) - Math.max(r.top, box.top - y);
        return w > GAP && h > GAP ? sum + w * h : sum;
      }, 0);
      if (covered < best.covered) best = { covered, x, y };
      if (covered === 0) break;
    }
    if (best.covered === 0) break;
  }
  stack.style.transform = `translate(${best.x}px, ${-best.y}px)`;
}

export function Toaster() {
  const { toasts } = useToast();
  const stack = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!toasts.length) return;
    const place = () => stack.current && keepClear(stack.current);
    place();
    let timer = 0;
    const settle = () => {
      clearTimeout(timer);
      timer = window.setTimeout(place, 120);
    };
    window.addEventListener("scroll", settle, { passive: true });
    window.addEventListener("resize", settle);
    // A dialog opening moves focus into it.
    window.addEventListener("focusin", settle);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", settle);
      window.removeEventListener("resize", settle);
      window.removeEventListener("focusin", settle);
    };
  }, [toasts]);

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, ...props }) {
        return (
          <Toast key={id} {...props}>
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && <ToastDescription>{description}</ToastDescription>}
            </div>
            {action}
            <ToastClose />
          </Toast>
        );
      })}
      <ToastViewport ref={stack} />
    </ToastProvider>
  );
}
