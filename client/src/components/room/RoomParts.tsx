import { Still } from "@/components/page/PageParts";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/layout/ThemeProvider";
import type { TripPhoto } from "@/lib/tripPhoto";
import { destinationPhoto, type DestinationPhoto } from "@/lib/destinationPhoto";
import { parseTimeToMinutes } from "@/lib/time";
import { LogoLink } from "@/components/TripMateLogo";
import "./room.css";

/** Full-page frame for the Trip Room screens. */
export function Room({ children, ...rest }: { children: ReactNode; "data-testid"?: string }) {
  return (
    <div className="room" {...rest}>
      <div className="room-grid">{children}</div>
    </div>
  );
}

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
    <button
      type="button"
      className="room-theme"
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
    >
      {theme === "dark" ? <Sun aria-hidden size={20} /> : <Moon aria-hidden size={20} />}
    </button>
  );
}

// League Gothic's average advance per character, in em. Close enough to size a
// line before it's painted, without measuring the DOM.
function emWidth(text: string, narrow: boolean): number {
  const em = Array.from(text).reduce((sum, ch) => {
    if (/[MWmw]/.test(ch)) return sum + 0.5;
    if (/[ilIjtf.' -]/.test(ch)) return sum + 0.2;
    if (/[A-Z]/.test(ch)) return sum + 0.37;
    if (/[\u0000-\u024f]/.test(ch)) return sum + 0.32;
    return sum + 0.7; // other scripts fall back to a wider face
  }, 0);
  return em * (narrow ? 0.71 : 1);
}

/** Font size (in cqi) that sets `text` across the stage, and the cut to use. */
export function fitLine(text: string) {
  const narrow = emWidth(text, false) > 2.9;
  return { size: 87 / emWidth(text, narrow), stretch: narrow ? "75%" : "100%" };
}

function toLines(name: string): string[] {
  const words = name.split(/\s+/).filter(Boolean);
  const per = Math.ceil(words.length / 3);
  return per <= 1
    ? words
    : [0, 1, 2].map((i) => words.slice(i * per, (i + 1) * per).join(" ")).filter(Boolean);
}

interface StageNameProps {
  name: string;
  poster: boolean;
  as: "h1" | "h2";
  testId?: string;
}

/**
 * The destination, as large as the space allows. Over a photo every line
 * shares one size; on the poster each line is set to the full width.
 */
function StageName({ name, poster, as: Tag, testId }: StageNameProps) {
  const lines = toLines(name).map((text) => ({ text, ...fitLine(text) }));
  const smallest = Math.min(...lines.map((l) => l.size));
  const sizes = lines.map((l) => (poster ? l.size : smallest));
  const total = sizes.reduce((a, b) => a + b, 0);
  const whole = fitLine(name);
  return (
    <Tag
      data-testid={testId}
      className={`stage-name${/[gjpqy]/.test(lines[lines.length - 1]?.text ?? "") ? " stage-name-low" : ""}`}
      style={{ "--one": `${whole.size}cqi`, "--one-stretch": whole.stretch } as CSSProperties}
    >
      {lines.map((l, i) => {
        // A single long name can't get taller by growing, so stretch it.
        const tall = poster && lines.length === 1 ? Math.min(2, Math.max(1, 44 / l.size)) : 1;
        return (
          <span
            key={i}
            style={
              {
                "--fit": `${sizes[i]}cqi`,
                "--share": sizes[i] / total,
                "--stretch": l.stretch,
                "--tall-by": tall,
              } as CSSProperties
            }
          >
            {i > 0 && " "}
            {l.text}
          </span>
        );
      })}
    </Tag>
  );
}

/** Whose photo it is and on what terms. Goes wherever the photo goes. */
export function PhotoCredit({ photo }: { photo: DestinationPhoto }) {
  return (
    <p className="stage-credit">
      <a href={photo.sourceUrl} target="_blank" rel="noreferrer">
        Photo: {photo.author}
      </a>
      {photo.licenseUrl ? (
        <a href={photo.licenseUrl} target="_blank" rel="noreferrer">
          {photo.license}, cropped
        </a>
      ) : (
        <span>{photo.license}, cropped</span>
      )}
    </p>
  );
}

interface StageProps {
  destination?: string;
  children?: ReactNode;
  compact?: boolean;
  /** Replaces the wordmark row; pass null inside the app frame. */
  top?: ReactNode;
  heading?: "h1" | "h2";
  titleTestId?: string;
  /** From `useTripPhoto`, for a trip. Without it only our own photos show. */
  image?: TripPhoto;
}

/** Photo with credit when we hold a licensed one, otherwise a type poster. */
export function Stage({
  destination = "",
  children,
  compact,
  top,
  heading = "h1",
  titleTestId,
  image,
}: StageProps) {
  const [place, ...region] = destination.split(",").map((s) => s.trim());
  const photo = image ? image.photo : destinationPhoto(destination);
  return (
    <header
      className={`stage${compact ? " stage-compact" : ""}${photo ? "" : " stage-poster"}${image ? " stage-any" : ""}`}
    >
      {photo && (
        <img
          className="stage-photo"
          src={photo.sm}
          srcSet={`${photo.sm} 1100w, ${photo.lg} 1600w`}
          sizes="(min-width: 900px) 50vw, 100vw"
          alt={photo.alt}
          style={{ objectPosition: photo.focus }}
          onError={image?.onError}
        />
      )}
      <div className="stage-top">
        {top === undefined ? (
          <>
            <LogoLink />
            <ThemeToggle />
          </>
        ) : (
          top
        )}
      </div>
      <div className="stage-foot">
        <StageName name={place} poster={!photo} as={heading} testId={titleTestId} />
        {region.length > 0 && <p className="stage-region">{region.join(", ")}</p>}
        {children}
        {photo && <PhotoCredit photo={photo} />}
      </div>
    </header>
  );
}

const day = (d: Date, opts: Intl.DateTimeFormatOptions) =>
  d.toLocaleDateString("en-IN", { timeZone: "UTC", ...opts });

/** "15 to 17 January, 3 days" */
export function tripDates(days?: number, start?: string | Date, end?: string | Date): string {
  const length = days ? `${days} ${Number(days) === 1 ? "day" : "days"}` : "";
  const s = start ? new Date(start) : null;
  if (!s || Number.isNaN(s.getTime())) return length;
  const e = end ? new Date(end) : null;
  const long = { day: "numeric", month: "long" } as const;
  if (!e || Number.isNaN(e.getTime()) || e <= s) return `${day(s, long)}, ${length}`;
  const sameMonth = s.getUTCMonth() === e.getUTCMonth();
  return `${day(s, sameMonth ? { day: "numeric" } : long)} to ${day(e, long)}, ${length}`;
}

export function dayDate(start: string | Date | undefined, index: number): string {
  const s = start ? new Date(start) : null;
  if (!s || Number.isNaN(s.getTime())) return "";
  s.setUTCDate(s.getUTCDate() + index);
  return day(s, { weekday: "long", day: "numeric", month: "long" });
}

/** "Day 2", with what the day is about when the plan says so. */
export function DayName({
  n,
  day,
  city,
}: {
  n: number | string;
  /** "Agra", or "Jaipur to Agra". Only on a trip through several cities. */
  city?: string;
  day?: { reasoning?: string; theme?: string };
}) {
  const about = (day?.theme || day?.reasoning || "").trim();
  // "Exploring Day 2" is what the planner writes when it has nothing to say.
  const title = /^exploring day \d+$/i.test(about) ? "" : about;
  return (
    <h2>
      Day {n}
      {city && (
        <>
          <span className="sr-only">, </span>
          <span className="plan-city">{city}</span>
        </>
      )}
      {title && (
        <>
          <span className="sr-only">: </span>
          <span className="plan-title">{title}</span>
        </>
      )}
    </h2>
  );
}

/** Where a time given in words falls in the day. */
const PARTS: [RegExp, number][] = [
  [/after\s?noon/i, 14 * 60],
  [/morning|breakfast/i, 9 * 60],
  [/noon|midday|lunch/i, 12 * 60 + 30],
  [/evening|sunset/i, 18 * 60],
  [/dinner|night/i, 20 * 60],
];

/** For showing only: the saved times and order stay as they are. No time comes last. */
export function sortByTime<T extends { time?: string }>(activities: T[] = []): T[] {
  const at = (a: T) => {
    const minutes = a.time ? parseTimeToMinutes(a.time) : NaN;
    if (!Number.isNaN(minutes)) return minutes;
    return PARTS.find(([words]) => words.test(a.time ?? ""))?.[1] ?? Infinity;
  };
  return [...activities].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
}

export function SpotTime({ time }: { time?: string }) {
  if (!time) return <span className="spot-time spot-time-none">Any time</span>;
  const total = parseTimeToMinutes(time);
  // "Morning", or whatever else the plan says.
  if (Number.isNaN(total)) return <span className="spot-time spot-time-none">{time}</span>;
  const h = Math.floor(total / 60);
  return (
    <span className="spot-time">
      {h % 12 || 12}:{String(total % 60).padStart(2, "0")}
      <small>{h < 12 ? "am" : "pm"}</small>
    </span>
  );
}

/** Where a spot is, unless that's just its name again. */
export function placeLine(spot: { title?: string; placeName?: string }): string {
  const plain = (s?: string) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
  return spot.title && plain(spot.title) !== plain(spot.placeName) ? spot.placeName || "" : "";
}

interface ScoreProps {
  going: number;
  skipping: number;
  atLeast?: boolean;
  /** Everyone still going has voted. */
  allVoted?: boolean;
}

/**
 * A red dot for a spot everyone has voted on. It lands once, when the last
 * vote comes in while you're looking; if it was already so, it's just there.
 */
function AllVoted({ done }: { done: boolean }) {
  const [landed, setLanded] = useState(done);
  if (!done) return null;
  return (
    <span
      className={`all-voted${landed ? "" : " all-voted-now"}`}
      onAnimationEnd={() => setLanded(true)}
      data-testid="spot-all-voted"
    >
      All voted
    </span>
  );
}

/** Who's in on a spot, and under it who's skipping, when anyone is. */
export function Score({ going, skipping, atLeast, allVoted }: ScoreProps) {
  const more = atLeast ? "+" : "";
  if (!going && !skipping) return <p className="score">No votes</p>;
  return (
    <p className={`score${going ? "" : " score-none"}`}>
      <span className="score-in">
        <b>
          {going}
          {going > 0 && more}
        </b>{" "}
        in
      </span>
      {skipping > 0 && (
        <span>
          {skipping}
          {more} skipping
        </span>
      )}
      {allVoted !== undefined && <AllVoted done={allVoted} />}
    </p>
  );
}

export const initial = (name: string) => (Array.from(name.trim())[0] || "?").toUpperCase();

interface CrewProps {
  people: Array<{ id?: string; name: string; here?: boolean; me?: boolean; out?: boolean }>;
  /** The visitor's own tile; an empty string shows the open seat. */
  you?: string;
}

const MAX_TILES = 6;

/** People with the same nickname get a number, so each tile is one person. */
export function crewNames(people: Array<{ name: string }>): string[] {
  const seen = new Map<string, number>();
  return people.map(({ name }) => {
    const key = name.trim().toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n > 1 ? `${name} ${n}` : name;
  });
}

/**
 * Everyone on the trip, as a row of tall initials. Someone who can't make it
 * keeps their seat, shown empty, and fills it again when they're back.
 */
export function Crew({ people, you }: CrewProps) {
  const out = people.filter((p) => p.out).length;
  const names = crewNames(people);
  const shown = people.length > MAX_TILES ? people.slice(0, MAX_TILES - 1) : people;
  const more = people.length - shown.length;
  const here = people.filter((p) => p.here && !p.me).map((p) => p.name);
  return (
    <>
      <p className="crew-count" aria-live="polite">
        {out > 0 && `${people.length - out} going, ${out} out`}
      </p>
      <ul className="crew" aria-label="Who's in">
        {shown.map(({ id, name, me, out: isOut }, i) => (
          <li key={id ?? i} className={isOut ? "crew-out" : undefined}>
            <span className="crew-tile" aria-hidden="true">
              {initial(name)}
            </span>
            <span className="crew-name">
              {names[i]}
              {me && " (you)"}
            </span>
            {isOut && <span className="crew-status">Out</span>}
          </li>
        ))}
        {more > 0 && (
          <li>
            <span className="crew-tile crew-more" aria-hidden="true">
              +{more}
            </span>
            <span className="crew-name">more</span>
          </li>
        )}
        {you !== undefined && (
          <li>
            <span
              className={`crew-tile ${you.trim() ? "crew-you" : "crew-seat"}`}
              aria-hidden="true"
            >
              {you.trim() ? initial(you) : ""}
            </span>
            <span className="crew-name">You</span>
          </li>
        )}
      </ul>
      {here.length > 0 && <p className="crew-here">Here now: {here.join(", ")}</p>}
    </>
  );
}

interface NoticeProps {
  title: string;
  body: string;
  action?: ReactNode;
  testId: string;
  /** An ordinary page title instead of the full poster. */
  plain?: boolean;
}

/** Expired, missing, offline and failed states share one poster layout. */
export function RoomNotice({ title, body, action, testId, plain }: NoticeProps) {
  return (
    <div className="room room-notice" data-testid={testId}>
      <div className="stage-top">
        <LogoLink />
        <ThemeToggle />
      </div>
      <div className={`notice-body${plain ? " notice-plain" : ""}`}>
        <h1>{title}</h1>
        <p>{body}</p>
        {action}
      </div>
    </div>
  );
}

/** Still, not pulsing: nothing on these screens loops. */
export function RoomLoading({ label, testId }: { label: string; testId: string }) {
  return (
    <div className="room room-notice" data-testid={testId} role="status">
      <div className="stage-top">
        <LogoLink />
      </div>
      <div className="notice-body">
        <Still label={label} />
      </div>
    </div>
  );
}
