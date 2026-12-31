import { useCallback, useRef, useState } from "react";

/** An element's width in rem, kept up to date: bigger text counts as less room. 0 until it shows. */
export function useWidth() {
  const [width, setWidth] = useState(0);
  const watch = useRef<ResizeObserver>();
  const ref = useCallback((el: HTMLElement | null) => {
    watch.current?.disconnect();
    if (!el) return;
    const read = () =>
      setWidth(
        el.getBoundingClientRect().width /
          (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16),
      );
    read();
    if (!("ResizeObserver" in window)) return;
    watch.current = new ResizeObserver(read);
    watch.current.observe(el);
  }, []);
  return [ref, width] as const;
}
