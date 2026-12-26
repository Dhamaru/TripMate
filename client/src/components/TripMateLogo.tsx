import { Link } from "wouter";

import { useId } from "react";

const OUTLINE = "M24 44 52 28 80 56 108 28 136 44V132L108 116 80 144 52 116 24 132z";

/** An M of four folded map panels. */
function Panels() {
  return (
    <>
      <path fill="#f6efe4" d="M24 44 52 28V116L24 132z" />
      <path fill="#c9bfb1" d="M52 28 80 56V144L52 116z" />
      <path fill="#f6efe4" d="M80 56 108 28V116L80 144z" />
      <path fill="#c9bfb1" d="M108 28 136 44V132L108 116z" />
      {/* Ink all round, so the cream panels hold their shape on a cream page. */}
      <path
        d={OUTLINE}
        fill="none"
        stroke="#12100e"
        strokeWidth="1.25"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
}

/** Folds and pin only, for the header. The same drawing is the icon in index.html. */
export function LogoSmall({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="16 4 128 146" className={`logo-small ${className}`} aria-hidden="true">
      <Panels />
      <path fill="#cf1d17" d="M112 66C103 51 91 43 91 29a21 21 0 1 1 42 0c0 14-12 22-21 37z" />
      <circle cx="112" cy="29" r="8" fill="#f6efe4" />
    </svg>
  );
}

/** The whole map: contours, a river, creases, and a route of three stops to the pin. */
export function LogoFull({ className = "" }: { className?: string }) {
  const clip = useId();
  return (
    <svg
      viewBox="20 14 120 134"
      className={className}
      aria-hidden="true"
      fill="none"
      data-testid="logo-full"
    >
      <clipPath id={clip}>
        <path d={OUTLINE} />
      </clipPath>
      <Panels />
      <g clipPath={`url(#${clip})`}>
        <g stroke="#5b534b" strokeOpacity="0.45" strokeWidth="1.1">
          <path d="M18 60C30 50 44 50 56 62s28 22 52 8 24-10 34-8" />
          <path d="M18 70C30 61 42 60 53 71s26 24 54 9 24-10 34-8" />
          <path d="M18 80C30 72 40 71 50 81s20 18 32 12" />
          <path d="M76 132c12-12 32-20 66-15" />
          <path d="M70 142c16-16 36-22 72-16" />
        </g>
        <path
          d="M20 116C40 100 52 112 66 112S88 96 100 92 124 92 140 78"
          stroke="#8fb3b8"
          strokeWidth="7"
        />
        <path
          d="M52 28V116M80 56V144M108 28V116"
          stroke="#12100e"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />
        <path
          d="M36 106C46 92 56 88 66 92S84 104 94 90 108 78 112 68"
          stroke="#cf1d17"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeDasharray="0.1 6.4"
        />
      </g>
      <g fill="#f6efe4" stroke="#cf1d17" strokeWidth="3">
        <circle cx="36" cy="106" r="4" />
        <circle cx="66" cy="92" r="4" />
        <circle cx="94" cy="90" r="4" />
      </g>
      <ellipse
        cx="118"
        cy="68"
        rx="10"
        ry="3"
        fill="#12100e"
        fillOpacity="0.32"
        transform="rotate(-14 118 68)"
      />
      <path fill="#cf1d17" d="M112 66C106 54 98 47 98 36a14 14 0 1 1 28 0c0 11-8 18-14 30z" />
      <circle cx="112" cy="36" r="5.5" fill="#f6efe4" />
    </svg>
  );
}

/** The mark and the name, for every header. */
export function TripMateLogo({ className = "" }: { className?: string }) {
  return (
    <span className={`logo-word ${className}`}>
      <LogoSmall />
      TripMate
    </span>
  );
}

/** Top left on every screen: opens the landing page, signed in or not. */
export function LogoLink({ className = "room-wordmark" }: { className?: string }) {
  return (
    <Link
      href="/"
      className={`logo-link ${className}`}
      aria-label="TripMate, back to the start"
      data-testid="logo-link"
      onClick={() => window.scrollTo({ top: 0, behavior: "instant" })}
    >
      <TripMateLogo />
    </Link>
  );
}
