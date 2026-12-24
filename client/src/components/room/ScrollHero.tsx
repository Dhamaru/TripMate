import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { destinationPhoto } from "@/lib/destinationPhoto";
import { ThemeToggle, fitLine } from "./RoomParts";
import "./hero.css";

/** `[past, ref]`: past is true once the element has scrolled up under the bar. */
export function useScrolledPast() {
  const [past, setPast] = useState(false);
  const [el, ref] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPast(false);
    if (!el || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(
      ([e]) => setPast(!e.isIntersecting && e.boundingClientRect.top < 0),
      { rootMargin: "-56px 0px 0px 0px" },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, [el]);
  return [past, ref] as const;
}

const prefersStill = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface ScrollHeroProps {
  destination?: string;
  /** A shorter opening on phones, when there's work to do right below it. */
  compact?: boolean;
  /** Lines under the name. */
  children?: ReactNode;
  /** Left of the bar, before the name. */
  lead?: ReactNode;
  /** Right of the bar, before the theme switch. */
  action?: ReactNode;
  /** Under the app's own header, which already has the logo and theme switch. */
  inApp?: boolean;
  titleTestId?: string;
}

/**
 * The photo and name open the page. As you scroll, the photo dims into a
 * backdrop and the name shrinks into the bar. The page carries the name up to
 * the bar by itself, so the name only has to scale on the way.
 */
export function ScrollHero({
  destination = "",
  compact,
  children,
  lead,
  action,
  inApp,
  titleTestId,
}: ScrollHeroProps) {
  const [place, ...region] = destination.split(",").map((s) => s.trim());
  const photo = destinationPhoto(destination);
  const { size, stretch } = fitLine(place || " ");
  // With no photo, a short name is stretched upwards to fill the poster.
  const tall = photo ? 1 : Math.min(2, Math.max(1, 44 / size));

  const root = useRef<HTMLDivElement>(null);
  // Reduced motion, or Motion failed to load: the finished bar, nothing moving.
  const [still, setStill] = useState(prefersStill);

  useEffect(() => {
    const el = root.current;
    if (!el || still || typeof ResizeObserver === "undefined") return;
    let live = true;
    let stop = () => {};
    let watch: ResizeObserver | undefined;

    const start = async () => {
      // Motion waits for the page to finish, so it never competes with the join
      // button on a slow phone. Scroll sooner and the page just scrolls.
      if (document.readyState !== "complete") {
        await new Promise((done) => window.addEventListener("load", done, { once: true }));
      }
      await new Promise((done) => setTimeout(done, 200));
      if (!live) return;
      const { animate, scroll } = await import("framer-motion/dom");
      await document.fonts.ready;
      if (!live) return;
      const get = (part: string) => el.querySelector<HTMLElement>(`[data-hero=${part}]`);

      const setUp = () => {
        stop();
        const name = get("name")!;
        const mini = get("mini")!;
        const from = name.getBoundingClientRect();
        const to = mini.getBoundingClientRect();
        const big = parseFloat(getComputedStyle(name).fontSize);
        const small = parseFloat(getComputedStyle(mini).fontSize);
        const stretched = parseFloat(getComputedStyle(name).getPropertyValue("--rise")) || 1;
        const oneLine = from.height < big * stretched * 1.4;
        // How far the page scrolls before both names stand on the same line.
        const barTop = get("bar")!.getBoundingClientRect().top;
        const travel = Math.max(1, from.bottom + window.scrollY - (to.bottom - barTop));
        const swap = oneLine ? [0, 0.98, 1] : [0, 0.75, 1];

        const run = (
          part: string,
          frames: Record<string, string[] | number[]>,
          times?: number[],
        ) => {
          const target = get(part);
          if (!target) return () => {};
          const control = animate(target, frames, { ease: "linear", duration: 1, times });
          const unlink = scroll(control, { offset: ["0px 0px", `${travel}px 0px`] as any });
          return () => {
            unlink();
            control.cancel();
            for (const key of Object.keys(frames)) target.style.removeProperty(key);
          };
        };
        const parts = [
          run("name", {
            transform: [
              "translateX(0px) scale(1, 1)",
              `translateX(${to.left - from.left}px) scale(${small / big}, ${small / big / stretched})`,
            ],
          }),
          run("ink", { opacity: [1, 1, 0] }, swap),
          // The lines under the name are gone before they'd slide behind the bar.
          run("lines", { opacity: [1, 1, 0, 0] }, [0, 0.7, 0.95, 1]),
          run("mini", { opacity: [0, 0, 1] }, swap),
          run("mark", { opacity: [1, 0, 0] }, [0, 0.6, 1]),
          run("fill", { opacity: [0, 0, 1] }, [0, 0.6, 1]),
          run("dim", { opacity: [0, 1] }),
          run("photo", { transform: ["translateY(0%)", "translateY(-10%)"] }),
          scroll((p: number) => el.toggleAttribute("data-stuck", p >= 1), {
            offset: ["0px 0px", `${travel}px 0px`] as any,
          }),
        ];
        stop = () => parts.forEach((end) => end());
      };

      let width = 0;
      watch = new ResizeObserver(() => {
        // A phone's address bar changes the height mid-scroll; only width counts.
        if (window.innerWidth === width) return;
        width = window.innerWidth;
        setUp();
      });
      watch.observe(el.querySelector(".hero-open")!);
    };
    start().catch(() => live && setStill(true));

    return () => {
      live = false;
      watch?.disconnect();
      stop();
    };
  }, [destination, still]);

  return (
    <div
      ref={root}
      className={`hero${photo ? "" : " hero-poster"}${compact ? " hero-compact" : ""}${still ? " hero-still" : ""}`}
      style={
        {
          "--one": `${size}cqi`,
          "--stretch": stretch,
          "--tall-by": tall,
          "--veil": photo?.veil,
        } as CSSProperties
      }
    >
      {photo && (
        <div className="hero-back">
          <img
            data-hero="photo"
            src={photo.sm}
            srcSet={`${photo.sm} 1100w, ${photo.lg} 1600w`}
            sizes="100vw"
            alt={photo.alt}
            style={{ objectPosition: photo.focus }}
          />
          <span data-hero="dim" />
        </div>
      )}
      <div className="hero-bar" data-hero="bar">
        <span className="hero-fill" data-hero="fill" />
        {lead}
        <span className="hero-slot">
          {!inApp && (
            <span className="room-wordmark" data-hero="mark">
              TripMate
            </span>
          )}
          <span className="hero-mini" data-hero="mini" data-name={place} aria-hidden="true" />
        </span>
        {action}
        {!inApp && <ThemeToggle />}
      </div>
      <header className="hero-open">
        <h1 data-hero="name" data-testid={titleTestId}>
          <span data-hero="ink">{place}</span>
        </h1>
        <div data-hero="lines">
          {region.length > 0 && <p className="stage-region">{region.join(", ")}</p>}
          {children}
        </div>
        {photo && (
          <p className="stage-credit">
            <a href={photo.sourceUrl} target="_blank" rel="noreferrer">
              Photo: {photo.author}
            </a>
            <a href={photo.licenseUrl} target="_blank" rel="noreferrer">
              {photo.license}, cropped
            </a>
          </p>
        )}
      </header>
    </div>
  );
}
