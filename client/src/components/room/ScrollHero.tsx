import { LogoLink } from "@/components/TripMateLogo";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { TripPhoto } from "@/lib/tripPhoto";
import { destinationPhoto } from "@/lib/destinationPhoto";
import { PhotoCredit, ThemeToggle, fitLine } from "./RoomParts";
import "./hero.css";

/** `[past, ref]`: past is true once the element has scrolled up under the bar. */
export function useScrolledPast() {
  const [past, setPast] = useState(false);
  const [el, ref] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPast(false);
    if (!el || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(
      ([e]) => setPast(!e.isIntersecting && e.boundingClientRect.bottom <= 57),
      { rootMargin: "-56px 0px 0px 0px" },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, [el]);
  return [past, ref] as const;
}

interface ScrollHeroProps {
  destination?: string;
  /** A shorter opening on phones, when there's work to do right below it. */
  compact?: boolean;
  /** Stays near-black, never a poster, when the trip has no photo. */
  reveal?: boolean;
  /** Lines under the name. */
  children?: ReactNode;
  /** Left of the bar, before the name. */
  lead?: ReactNode;
  /** Right of the bar, before the theme switch. */
  action?: ReactNode;
  /** Under the app's own header, which already has the logo and theme switch. */
  inApp?: boolean;
  titleTestId?: string;
  /** From `useTripPhoto`, for a trip. Without it only our own photos show. */
  image?: TripPhoto;
}

/**
 * The name opens the page and scrolls away under the bar, which then carries it
 * in small. The photo stays fixed behind it and fades out before the page below. All the moving parts are
 * CSS transitions on opacity and transform; the script only says where we are.
 */
export function ScrollHero({
  destination = "",
  compact,
  reveal,
  children,
  lead,
  action,
  inApp,
  titleTestId,
  image,
}: ScrollHeroProps) {
  const [place, ...region] = destination.split(",").map((s) => s.trim());
  const photo = image ? image.photo : destinationPhoto(destination);
  const poster = !photo && !reveal;
  const { size, stretch } = fitLine(place || " ");
  // On a poster, a short name is stretched upwards to fill it.
  const tall = poster ? Math.min(2, Math.max(1, 44 / size)) : 1;

  const [scrolled, setScrolled] = useState(false);
  // The bar has reached the top, so its slice of the photo lines up with the photo.
  const [atTop, setAtTop] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const look = () => {
      setScrolled(window.scrollY > 8);
      setAtTop(window.scrollY > 8 && (bar.current?.getBoundingClientRect().top ?? 1) <= 0);
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    return () => window.removeEventListener("scroll", look);
  }, []);
  const [named, name] = useScrolledPast();
  const [stuck, opening] = useScrolledPast();

  return (
    <div
      className={`hero${poster ? " hero-poster" : ""}${photo ? " hero-photo" : ""}${compact ? " hero-compact" : ""}${reveal ? " hero-reveal" : ""}${/[gjpqy]/.test(place || "") ? " hero-low" : ""}`}
      data-scrolled={scrolled || undefined}
      data-top={atTop || undefined}
      data-named={named || undefined}
      data-stuck={stuck || undefined}
      style={
        {
          "--one": `${size}cqi`,
          "--stretch": stretch,
          "--tall-by": tall,
          "--veil": photo?.veil,
        } as CSSProperties
      }
    >
      {/* Without a photo the words still need something dark behind them. */}
      {!poster && (
        <div className="hero-back">
          {photo && (
            <img
              src={photo.sm}
              srcSet={`${photo.sm} 1100w, ${photo.lg} 1600w`}
              sizes="100vw"
              alt={photo.alt}
              style={{ objectPosition: photo.focus }}
              onError={image?.onError}
            />
          )}
        </div>
      )}
      <div className="hero-bar" ref={bar}>
        <span className="hero-fill">
          {/* The same slice of the photo, so it stays in view while you read. */}
          {photo && (
            <img src={photo.sm} alt="" style={{ objectPosition: photo.focus }} aria-hidden="true" />
          )}
        </span>
        {lead}
        <span className="hero-slot">
          {!inApp && <LogoLink className="room-wordmark hero-mark" />}
          <span className="hero-mini" data-name={place} aria-hidden="true" />
        </span>
        {action}
        {!inApp && <ThemeToggle />}
      </div>
      <header className="hero-open">
        <h1 data-testid={titleTestId} ref={name}>
          <span>{place}</span>
        </h1>
        <div className="hero-foot" ref={opening}>
          {region.length > 0 && <p className="stage-region">{region.join(", ")}</p>}
          {children}
          {photo && <PhotoCredit photo={photo} />}
        </div>
      </header>
    </div>
  );
}
