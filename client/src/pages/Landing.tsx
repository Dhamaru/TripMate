import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { Field } from "@/components/page/PageParts";
import { PlaceSearchDropdown, usePlaceSearchKeys } from "@/components/PlaceSearchDropdown";
import {
  Crew,
  Room,
  SpotTime,
  Stage,
  ThemeToggle,
  fitLine,
  initial,
} from "@/components/room/RoomParts";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import type { PlaceSuggestion } from "@/hooks/usePlaceSuggestions";
import { destinationPhoto } from "@/lib/destinationPhoto";
import "./landing.css";

type Beat = "chat" | "vote" | "start";

// Made up for the story, and labelled as an example on screen.
const CHAT = [
  ["Kabir", "goa pakka??"],
  ["Meera", "which dates"],
  ["Rohan", "bro i have exams till 14"],
  ["Zoya", "manali > goa"],
  ["Kabir", "who's booking the train"],
  ["Meera", "scroll up i sent a list"],
  ["Rohan", "which list"],
  ["Zoya", "so is it happening or not"],
  ["Kabir", "hello??"],
];

const STEPS = [
  ["Start a room", "Pick a place and dates. Build the plan yourself, or let Atlas draft one."],
  ["Drop one link", "Your friends tap it in the group chat. A nickname is all they need."],
  ["See who's in", "Everyone votes on each stop, and the counts change as they do."],
];

const TOOLS = [
  ["A plan you can move around", "Every stop has a time, a place and a vote."],
  ["Atlas, when you're stuck", "Ask it to fix a day, check the weather or trim the budget."],
  ["One shared budget", "Log what you pay and see what's left."],
  ["Maps without signal", "Save an area before you leave."],
  ["A packing list that knows the forecast", "Tick things off as they go in the bag."],
  ["Currency and translation", "Rates and phrases for wherever you land."],
  ["Emergency numbers", "Who to call, and the nearest hospital."],
  ["A journal", "Photos and notes by day, with a recap at the end."],
];

const HOLD_MS = 1200;
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Beat one: hold the button and the chat gets out of the trip's way. */
function Chaos({ onDone, onSkip }: { onDone: () => void; onSkip: () => void }) {
  const section = useRef<HTMLElement>(null);
  const hold = useRef({ p: 0, holding: false, frame: 0, last: 0 });
  const [hint, setHint] = useState("");
  const [lit, setLit] = useState(false);
  const [still] = useState(calm);
  const photo = destinationPhoto("Goa")!;

  const step = (now: number) => {
    const h = hold.current;
    const moved = (now - h.last) / HOLD_MS;
    h.last = now;
    // Letting go runs it back twice as fast.
    h.p = Math.min(1, Math.max(0, h.p + (h.holding ? moved : -2 * moved)));
    section.current?.style.setProperty("--p", h.p.toFixed(3));
    setLit(h.p > 0.45);
    if (h.p === 1) return onDone();
    if (h.p > 0 || h.holding) h.frame = requestAnimationFrame(step);
    else h.frame = 0;
  };
  const press = () => {
    if (still) return;
    hold.current.holding = true;
    setHint("");
    if (!hold.current.frame) {
      hold.current.last = performance.now();
      hold.current.frame = requestAnimationFrame(step);
    }
  };
  const release = () => {
    if (hold.current.holding && hold.current.p < 1) setHint("Keep holding a little longer.");
    hold.current.holding = false;
  };
  useEffect(() => {
    const h = hold.current;
    return () => cancelAnimationFrame(h.frame);
  }, []);

  const isPress = (key: string) => key === " " || key === "Enter";

  return (
    <section className="chaos" ref={section} data-lit={lit} aria-label="The story so far">
      <div className="chaos-photo" aria-hidden="true">
        <img src={photo.lg} alt="" style={{ objectPosition: photo.focus }} />
      </div>
      <ul className="chat" aria-label="Example group chat">
        {CHAT.map(([who, text], n) => (
          <li
            key={n}
            style={
              {
                "--n": n,
                "--in": `${[0, 9, 2, 14, 5, 0, 11, 3, 8][n]}%`,
                "--tilt": `${[-1.5, 1, -0.5, 2, -1, 0.5, -2, 1, -0.5][n]}deg`,
                "--dx": `${[-40, 30, -20, 45, -30, 15, 35, -45, 20][n]}vw`,
                "--spin": `${[-30, 20, -14, 26, -22, 12, 30, -26, 18][n]}deg`,
              } as CSSProperties
            }
          >
            <span className="face" aria-hidden="true">
              {initial(who)}
            </span>
            <p>
              <span className="sr-only">{who}: </span>
              {text}
            </p>
          </li>
        ))}
      </ul>
      <div className="chaos-foot">
        <h1 data-testid="hero-title">The trip is stuck in the group chat</h1>
        <p data-testid="hero-description">
          TripMate turns it into one plan that everyone can see and vote on.
        </p>
        <div className="chaos-act">
          <button
            type="button"
            className="hold"
            data-testid="button-hold"
            onPointerDown={(e) => e.button === 0 && press()}
            onPointerUp={release}
            onPointerLeave={release}
            onPointerCancel={release}
            onContextMenu={(e) => e.preventDefault()}
            onBlur={release}
            onKeyDown={(e) => {
              if (still || !isPress(e.key)) return;
              e.preventDefault();
              if (!e.repeat) press();
            }}
            onKeyUp={(e) => {
              if (still || !isPress(e.key)) return;
              e.preventDefault();
              release();
            }}
            onClick={(e) => {
              // A screen reader's "activate" can't be held, so it counts as done.
              if (still || (e.detail === 0 && !hold.current.holding && hold.current.p === 0))
                onDone();
            }}
          >
            <span>{still ? "Rescue it" : "Hold to rescue it"}</span>
          </button>
          <button type="button" className="link" onClick={onSkip} data-testid="button-skip-story">
            Skip the story
          </button>
        </div>
        <p className="chaos-note" role="status">
          {hint || "Example chat."}
        </p>
      </div>
    </section>
  );
}

/** Beat two: the same spot, tally and moment a real friend gets. */
function DemoVote({ onNext, onSkip }: { onNext: () => void; onSkip: () => void }) {
  const [vote, setVote] = useState<1 | -1 | 0>(0);
  const [moment, setMoment] = useState(0);
  const cheer = fitLine("You're in");
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);

  return (
    <Room>
      <Stage destination="Goa" compact top={null} heading="h2">
        <p className="stage-line">
          15 to 17 January, 3 days
          <span>Demo trip with made-up friends</span>
        </p>
      </Stage>
      <div className="room-main beat">
        <h1 ref={title} tabIndex={-1} className="outline-none">
          Are you in?
        </h1>
        <div className="mt-5">
          <Crew people={["Kabir", "Meera", "Rohan"].map((name) => ({ name }))} you="" />
        </div>
        <div className="spot">
          <SpotTime time="04:30 PM" />
          <div>
            <h3>Sunset at Chapora Fort</h3>
            <p className="spot-place">Vagator</p>
            <div className="tally">
              {vote === 1 && <b aria-hidden="true">Y</b>}
              <i />
              <i />
              {vote === -1 && <i className="tally-skip" />}
              <span role="status" data-testid="demo-count">
                {vote === 1 ? "3 in" : vote === -1 ? "2 in, 1 skipping" : "2 in"}
              </span>
            </div>
          </div>
          <div className="spot-actions" role="group" aria-label="Vote on Sunset at Chapora Fort">
            <button
              type="button"
              className={`btn${vote === 0 ? " btn-main" : ""}`}
              aria-pressed={vote === 1}
              data-testid="demo-vote-in"
              onClick={() => {
                setVote(vote === 1 ? 0 : 1);
                setMoment(vote === 1 ? 0 : moment + 1);
              }}
            >
              I'm in
            </button>
            <button
              type="button"
              className="btn"
              aria-pressed={vote === -1}
              onClick={() => {
                setVote(vote === -1 ? 0 : -1);
                setMoment(0);
              }}
            >
              Skip
            </button>
          </div>
          {moment > 0 && (
            <div
              className="im-in"
              key={moment}
              aria-hidden="true"
              onAnimationEnd={(e) => e.target === e.currentTarget && setMoment(0)}
            >
              <span
                style={{ "--fit": `${cheer.size}cqi`, "--stretch": cheer.stretch } as CSSProperties}
              >
                You're in
              </span>
            </div>
          )}
        </div>
        {vote === 0 ? (
          <button type="button" className="link" onClick={onSkip}>
            Skip the story
          </button>
        ) : (
          <>
            <p>That's how a group decides here. One tap each, and everyone sees the count.</p>
            <button
              type="button"
              className="btn btn-main mt-5"
              onClick={onNext}
              data-testid="button-to-start"
            >
              Start your own room
            </button>
          </>
        )}
      </div>
    </Room>
  );
}

/** Beat three: name a place and it goes up on the poster. */
function StartRoom({ focus }: { focus: boolean }) {
  const [, navigate] = useLocation();
  const [destination, setDestination] = useState("");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) title.current?.focus({ preventScroll: true });
  }, [focus]);

  // Free geocoder, not the signed-in place search: this page is public.
  useEffect(() => {
    const q = destination.trim();
    if (!open || q.length < 3) return setSuggestions([]);
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/geocode?q=${encodeURIComponent(q)}`, {
          signal: stop.signal,
        });
        const found = res.ok ? await res.json() : [];
        setSuggestions(
          (Array.isArray(found) ? found : []).slice(0, 5).map((p: any, i: number) => ({
            id: String(p.place_id ?? i),
            name: p.name || p.display_name?.split(",")[0] || "",
            address: p.display_name?.split(",").slice(1).join(",").trim(),
            display_name: p.display_name || "",
          })),
        );
      } catch {
        // Typing the name still works without suggestions.
      }
    }, 280);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [destination, open]);

  const pick = (p: PlaceSuggestion) => {
    setDestination(p.name);
    setOpen(false);
  };
  const keys = usePlaceSearchKeys(suggestions, open, pick, () => setOpen(false));
  const start = (e: FormEvent) => {
    e.preventDefault();
    const q = destination.trim();
    navigate(q ? `/signup?destination=${encodeURIComponent(q)}` : "/signup");
  };

  return (
    <Room>
      <Stage destination={destination.trim() || "Where to?"} compact top={null} heading="h2">
        <p className="stage-line">
          {destination.trim() ? "Good choice. Who's coming?" : "Type a place and it goes up here."}
        </p>
      </Stage>
      <div className="room-main beat">
        <h1 ref={title} tabIndex={-1} className="outline-none">
          Start your room
        </h1>
        <p>
          Pick where you're going. You'll have a link for the group chat in a couple of minutes.
        </p>
        <form onSubmit={start} className="mt-6 grid gap-5">
          <Field id="land-destination" label="Where are you going?">
            <div className="relative">
              <Input
                id="land-destination"
                value={destination}
                autoComplete="off"
                placeholder="Goa, Hampi, Munnar"
                onChange={(e) => {
                  setDestination(e.target.value);
                  setOpen(true);
                }}
                onKeyDown={keys.onKeyDown}
                onBlur={() => setTimeout(() => setOpen(false), 150)}
                data-testid="input-destination"
              />
              <PlaceSearchDropdown
                suggestions={suggestions}
                isLoading={false}
                visible={open}
                activeIndex={keys.activeIndex}
                onSelect={pick}
              />
            </div>
          </Field>
          <button type="submit" className="btn btn-main btn-lg" data-testid="button-get-started">
            Start a room
          </button>
        </form>
        <p>Free to start. Friends who join by link don't need an account.</p>
      </div>
    </Room>
  );
}

interface Stats {
  tripsPlanned: number;
  destinationsPlanned: number;
  travelers: number;
}

export default function Landing() {
  const { isAuthenticated, isLoading } = useAuth();
  const [, navigate] = useLocation();
  const [beat, setBeat] = useState<Beat>("chat");
  const [stats, setStats] = useState<Stats | null>(null);
  const [places, setPlaces] = useState<Array<{ destination: string; tripCount: number }>>([]);

  useEffect(() => {
    if (!isLoading && isAuthenticated) navigate("/app/home");
  }, [isAuthenticated, isLoading, navigate]);

  // Real numbers only; the server leaves out guest and test accounts. If they
  // don't load, the section doesn't show.
  useEffect(() => {
    const get = (path: string) =>
      fetch(`/api/v1/public/${path}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    void get("stats").then((s) => s && setStats(s));
    void get("top-destinations").then((d) => d?.destinations && setPlaces(d.destinations));
  }, []);

  const go = (next: Beat) => {
    setBeat(next);
    window.scrollTo(0, 0);
  };

  return (
    <div className="land">
      <header className={`land-top${beat === "vote" ? " lit" : ""}`}>
        <span className="room-wordmark">TripMate</span>
        <span>
          <Link href="/signin" className="link">
            Sign in
          </Link>
          <ThemeToggle />
        </span>
      </header>

      <main>
        {beat === "chat" && <Chaos onDone={() => go("vote")} onSkip={() => go("start")} />}
        {beat === "vote" && <DemoVote onNext={() => go("start")} onSkip={() => go("start")} />}
        {beat === "start" && <StartRoom focus />}

        <div className="land-more">
          <section>
            <h2>One link does it</h2>
            <ol className="steps">
              {STEPS.map(([title, body]) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </li>
              ))}
            </ol>
          </section>

          <section>
            <h2 data-testid="features-title">Then the rest of the trip</h2>
            <ul className="tools">
              {TOOLS.map(([title, body]) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </li>
              ))}
            </ul>
          </section>

          {places.length > 0 && (
            <section>
              <h2>Where people are going</h2>
              {stats && (
                <p className="mt-3 text-muted-foreground">
                  {stats.tripsPlanned} trips to {stats.destinationsPlanned} places so far, by{" "}
                  {stats.travelers} travellers.
                </p>
              )}
              <ul className="places">
                {places.map((p) => (
                  <li key={p.destination}>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/signup?destination=${encodeURIComponent(p.destination.trim())}`)
                      }
                    >
                      {p.destination.split(",")[0]}
                      <small>
                        {p.tripCount} {p.tripCount === 1 ? "trip" : "trips"}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </main>

      <footer className="land-end">
        {beat === "start" ? (
          <span className="room-wordmark">TripMate</span>
        ) : (
          <button type="button" className="btn" onClick={() => go("start")}>
            Start a room
          </button>
        )}
        <nav aria-label="More">
          <Link href="/help" className="link">
            Help
          </Link>
          <Link href="/contact" className="link">
            Contact
          </Link>
          <Link href="/privacy" className="link">
            Privacy
          </Link>
          <Link href="/terms" className="link">
            Terms
          </Link>
        </nav>
      </footer>
    </div>
  );
}
