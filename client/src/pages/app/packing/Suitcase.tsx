import type { Ref } from "react";

/** Fills as things are ticked. `part` is the real share packed, 0 to 1. */
export function Suitcase({ part, at }: { part: number; at?: Ref<SVGSVGElement> }) {
  return (
    <svg
      ref={at}
      viewBox="0 0 96 88"
      className="suitcase"
      data-full={part === 1 || undefined}
      data-testid="suitcase"
      aria-hidden="true"
    >
      <clipPath id="suitcase-inside">
        <rect x="5" y="21" width="86" height="58" rx="5" />
      </clipPath>
      <path className="case-line" d="M34 18V8a4 4 0 0 1 4-4h20a4 4 0 0 1 4 4v10" />
      <g clipPath="url(#suitcase-inside)">
        <rect
          className="case-fill"
          x="5"
          y="21"
          width="86"
          height="58"
          style={{ transform: `scaleY(${part})` }}
        />
      </g>
      <rect className="case-line" x="3" y="19" width="90" height="62" rx="7" />
      <g className="case-straps">
        <path className="case-line" d="M24 19v62M72 19v62" />
      </g>
    </svg>
  );
}

/** The ticked thing's name hops into the case, if the case is on screen. It never waits for anything, and nothing waits for it. */
export function hop(from: Element | null, to: Element | null, name: string) {
  if (!from || !to || !("animate" in from)) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  // Under the page's header the case, or the row, can't be seen: nothing to fly to or from.
  const top = document.querySelector(".shell-top")?.getBoundingClientRect().bottom ?? 0;
  const inView = (r: DOMRect) => r.top >= top && r.bottom <= window.innerHeight;
  if (!inView(b) || a.top < top) return;
  const chip = document.createElement("span");
  chip.className = "pack-hop";
  chip.setAttribute("aria-hidden", "true");
  chip.textContent = name;
  chip.style.left = `${a.left}px`;
  chip.style.top = `${a.top + a.height / 2 - 14}px`;
  document.body.append(chip);
  const move = `translate(${b.left + b.width / 2 - a.left}px, ${b.top + b.height / 2 - a.top - a.height / 2}px)`;
  const gone = chip.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: `${move} scale(0.4)`, opacity: 0 },
    ],
    { duration: 380, easing: "cubic-bezier(0.4, 0, 0.7, 1)" },
  );
  gone.onfinish = gone.oncancel = () => chip.remove();
}
