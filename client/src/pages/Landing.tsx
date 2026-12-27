import { LogoFull, LogoLink } from "@/components/TripMateLogo";
import { CloudSun, Coins, Languages, Link2, Luggage, NotebookPen, Phone } from "lucide-react";
import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { Link, useLocation } from "wouter";
import { LeadControls, LeadPhotos, useLeadPhotos } from "@/components/landing/LeadPhotos";
import { PlaceWall } from "@/components/dashboard/WhereTo";
import { Field } from "@/components/page/PageParts";
import { PlaceSearchDropdown, usePlaceSearchKeys } from "@/components/PlaceSearchDropdown";
import { PhotoCredit, SpotTime, ThemeToggle, fitLine, initial } from "@/components/room/RoomParts";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import type { PlaceSuggestion } from "@/hooks/usePlaceSuggestions";
import { openedApp } from "@/lib/appLaunch";
import { destinationPhoto } from "@/lib/destinationPhoto";
import "./landing.css";

// Only for people signed in, so visitors don't download it.
const AccountMenu = lazy(() =>
  import("@/components/AccountMenu").catch(() => ({ default: (): JSX.Element | null => null })),
);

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

const HIGHLIGHTS = [
  [
    Link2,
    "Join by link, then vote",
    "Friends pick a nickname, no account, and vote on every stop.",
  ],
  [NotebookPen, "A journal", "Photos and notes by day, with a recap at the end."],
  [Coins, "Currency", "Convert a price before you pay it."],
  [CloudSun, "Weather", "What it's like there, and the days ahead."],
  [Languages, "Phrases", "Hello and thank you, or any line you need, in another language."],
  [Phone, "Emergency numbers", "Who to call, and hospitals near you."],
  [Luggage, "Packing", "A list that checks the weather. Tick things off as they go in the bag."],
] as const;

const TOOLS = [
  ["A plan for every day", "Build it yourself or let Atlas draft it, then move stops around."],
  ["One budget", "Log what you pay and see what's left."],
  ["Share it, or don't", "Add family or friends and choose who can edit. Or keep it to yourself."],
  ["Atlas, when you're stuck", "Ask it to change a day, check the weather or go over the budget."],
];

const ASK = "Where to next?";
const HOLD_MS = 1200;
const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Hold the button and the example chat clears to show the trip behind it. */
function HoldToClear({ onDone }: { onDone: () => void }) {
  const section = useRef<HTMLDivElement>(null);
  const hold = useRef({ p: 0, holding: false, frame: 0, last: 0 });
  const [hint, setHint] = useState("");
  const [lit, setLit] = useState(false);
  const [holding, setHolding] = useState(false);
  const [still] = useState(calm);
  const photo = destinationPhoto("Goa")!;

  const step = (now: number) => {
    const h = hold.current;
    const moved = (now - h.last) / HOLD_MS;
    h.last = now;
    // Letting go runs it back twice as fast.
    h.p = Math.min(1, Math.max(0, h.p + (h.holding ? moved : -2 * moved)));
    section.current?.style.setProperty("--p", h.p.toFixed(3));
    setLit(h.p > 0.2);
    if (h.p === 1) return onDone();
    if (h.p > 0 || h.holding) h.frame = requestAnimationFrame(step);
    else h.frame = 0;
  };
  const press = () => {
    if (still) return;
    hold.current.holding = true;
    setHolding(true);
    setHint("");
    if (!hold.current.frame) {
      hold.current.last = performance.now();
      hold.current.frame = requestAnimationFrame(step);
    }
  };
  const release = () => {
    if (hold.current.holding && hold.current.p < 1) setHint("Keep holding until the bar is full.");
    hold.current.holding = false;
    setHolding(false);
  };
  useEffect(() => {
    const h = hold.current;
    return () => cancelAnimationFrame(h.frame);
  }, []);

  const label = still ? "Clear the chat" : holding ? "Keep holding" : "Hold to clear the chat";
  const isPress = (key: string) => key === " " || key === "Enter";

  return (
    <div className="chaos" ref={section} data-lit={lit}>
      <div className="chaos-photo" aria-hidden="true">
        <img loading="lazy" src={photo.lg} alt="" style={{ objectPosition: photo.focus }} />
      </div>
      <ul className="crowd-chat" aria-label="Example group chat">
        {CHAT.map(([who, text], n) => (
          <li
            key={n}
            style={
              {
                "--n": n,
                "--in": `${[0, 9, 2, 14, 5, 0, 11, 3, 8][n]}%`,
                "--tilt": `${[-1.5, 1, -0.5, 2, -1, 0.5, -2, 1, -0.5][n]}deg`,
                "--dx": `${[-40, 30, -20, 45, -30, 15, 35, -45, 20][n]}cqi`,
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
          <span data-label={label}>{label}</span>
        </button>
        <p className="chaos-note" role="status">
          {lit
            ? `Photo: ${photo.author}, ${photo.license}, cropped`
            : hint || "Example chat with made-up friends."}
        </p>
      </div>
    </div>
  );
}

/** The same spot, tally and moment a real friend gets. */
function DemoVote({ focus }: { focus: boolean }) {
  const [vote, setVote] = useState<1 | -1 | 0>(0);
  const [moment, setMoment] = useState(0);
  const cheer = fitLine("You're in");
  const photo = destinationPhoto("Goa")!;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) title.current?.focus({ preventScroll: true });
  }, [focus]);

  return (
    <div className="demo">
      <div className="demo-photo lit">
        <img
          loading="lazy"
          src={photo.sm}
          alt={photo.alt}
          style={{ objectPosition: photo.focus }}
        />
        <PhotoCredit photo={photo} />
      </div>
      <div className="demo-body">
        <h3 ref={title} tabIndex={-1} className="demo-title">
          Are you in?
        </h3>
        <p className="spot-place">Goa. Demo trip with made-up friends</p>
        <div className="spot">
          <SpotTime time="04:30 PM" />
          <div>
            <h4>Sunset at Chapora Fort</h4>
            <p className="spot-place">Vagator</p>
            <div className="tally">
              <b aria-hidden="true">K</b>
              <b aria-hidden="true">M</b>
              {vote !== 0 && (
                <b aria-hidden="true" className={vote === -1 ? "tally-skip" : undefined}>
                  Y
                </b>
              )}
              <span role="status" data-testid="demo-count">
                {vote === 1 ? "3 in" : vote === -1 ? "2 in, 1 skipping" : "2 in"}
              </span>
            </div>
          </div>
          <div className="spot-actions" role="group" aria-label="Vote on Sunset at Chapora Fort">
            <button
              type="button"
              className="btn"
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
        <p role="status">
          {vote !== 0 && "That's the whole thing. One tap each, and everyone sees the count."}
        </p>
      </div>
    </div>
  );
}

// Spent once the landing page is left, so the logo can bring them back to it.
let opening = openedApp();

const signUpFor = (place: string) => `/signup?destination=${encodeURIComponent(place)}`;

/** Name a place and it takes over the headline, and the photo when we have one. */
function Lead({ planTo }: { planTo: string }) {
  const [, navigate] = useLocation();
  const [destination, setDestination] = useState("");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  // Free geocoder, not the signed-in place search: this page is public.
  useEffect(() => {
    const q = destination.trim();
    // Places for the older text go at once, so Enter can't pick one of them.
    setSuggestions([]);
    if (!open || q.length < 3) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/geocode?first=in&q=${encodeURIComponent(q)}`, {
          signal: stop.signal,
        });
        const found = res.ok ? await res.json() : [];
        // One line per place: the city and its district are the same trip.
        const seen = new Set<string>();
        const places = (Array.isArray(found) ? found : []).filter((p: any) => {
          const key = p.address
            ? [p.name, p.address.state, p.address.country].join("|").toLowerCase()
            : String(p.display_name);
          return !seen.has(key) && seen.add(key);
        });
        // One Indian place leads; the others don't push the rest of the world out.
        const indian = places.filter((p: any) => p.address?.country_code === "in");
        const abroad = places.filter((p: any) => !indian.includes(p));
        const list = [...indian.slice(0, 1), ...abroad.slice(0, 3), ...indian.slice(1)];
        setSuggestions(
          list.slice(0, 5).map((p: any, i: number) => ({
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
    navigate(q ? signUpFor(q) : planTo);
  };

  const typed = destination.trim();
  const slides = useLeadPhotos(typed, typing || Boolean(typed));
  const { size, stretch } = fitLine(typed || ASK);

  return (
    <section className="lead lit">
      <LeadPhotos slides={slides} />
      <div className="lead-body">
        <LogoFull className="lead-logo" />
        <h1
          data-testid="hero-title"
          style={{ "--fit": `${size}cqi`, fontStretch: stretch } as CSSProperties}
        >
          {typed || ASK}
        </h1>
        <p data-testid="hero-description">
          Plan it day by day, then check money, phrases, weather and emergency numbers before you
          go. On your own, with family or with friends.
        </p>
        <form onSubmit={start}>
          <Field id="land-destination" label="Name a place">
            <div className="relative">
              <Input
                id="land-destination"
                value={destination}
                autoComplete="off"
                placeholder="Goa, Bali, Tokyo"
                onChange={(e) => {
                  setDestination(e.target.value);
                  setOpen(true);
                }}
                onKeyDown={keys.onKeyDown}
                onFocus={() => setTyping(true)}
                onBlur={() => {
                  setTyping(false);
                  setTimeout(() => setOpen(false), 150);
                }}
                data-testid="input-destination"
              />
              <PlaceSearchDropdown
                suggestions={suggestions}
                isLoading={false}
                visible={open}
                activeIndex={keys.activeIndex}
                onSelect={pick}
                className="lead-places"
              />
            </div>
          </Field>
          <button type="submit" className="btn btn-main btn-lg" data-testid="button-get-started">
            Plan a trip
          </button>
        </form>
        <LeadControls slides={slides} />
      </div>
    </section>
  );
}

export default function Landing() {
  const { user, isAuthenticated } = useAuth();
  // Friends who joined by nickname have no planner; sign-up makes theirs an account.
  const planTo = isAuthenticated && !user?.isRoomGuest ? "/app/planner" : "/signup";
  const [, navigate] = useLocation();
  const [cleared, setCleared] = useState(false);
  const [places, setPlaces] = useState<Array<{ destination: string }>>([]);

  // Opening the installed app goes to Home; nobody else is sent away from here.
  useEffect(() => {
    if (opening && isAuthenticated) navigate("/app/home", { replace: true });
  }, [isAuthenticated, navigate]);
  useEffect(
    () => () => {
      opening = false;
    },
    [],
  );

  // Places people really planned; the server leaves out guest and test
  // accounts. Too few, or none loaded, and the section doesn't show.
  useEffect(() => {
    fetch("/api/v1/public/top-destinations")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.destinations && setPlaces(d.destinations))
      .catch(() => {});
  }, []);

  return (
    <div className="land">
      <header className="land-top lit">
        <LogoLink />
        <span>
          {isAuthenticated ? (
            <Link href="/app/trips" className="btn btn-main btn-sm" data-testid="link-my-trips">
              Go to my trips
            </Link>
          ) : (
            <Link href="/signin" className="link">
              Sign in
            </Link>
          )}
          {isAuthenticated && !user?.isRoomGuest && !user?.isGuest && (
            <Suspense fallback={<span className="h-11 w-11" />}>
              <AccountMenu />
            </Suspense>
          )}
          <ThemeToggle />
        </span>
      </header>

      <main>
        <Lead planTo={planTo} />

        <div className="land-more">
          <PlaceWall to={signUpFor} />

          <section className="crowd">
            <div>
              <h2>Stuck in the group chat? Put it to a vote</h2>
              <p>
                Send one link. Friends pick a nickname and tap I'm in or Skip on every stop, with no
                account to make. The counts change as they vote.
              </p>
              {!cleared && (
                <button
                  type="button"
                  className="link"
                  onClick={() => setCleared(true)}
                  data-testid="button-skip-story"
                >
                  Go straight to the vote
                </button>
              )}
            </div>
            {cleared ? <DemoVote focus /> : <HoldToClear onDone={() => setCleared(true)} />}
          </section>

          <section>
            <h2 data-testid="features-title">One place for the whole trip</h2>
            <ul className="highs" data-testid="highlights">
              {HIGHLIGHTS.map(([Icon, title, body]) => (
                <li key={title}>
                  <Icon aria-hidden="true" />
                  <h3>{title}</h3>
                  <p>{body}</p>
                </li>
              ))}
            </ul>
            <ul className="tools">
              {TOOLS.map(([title, body]) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </li>
              ))}
            </ul>
          </section>

          {places.length >= 4 && (
            <section>
              <h2>Where people are going</h2>
              <ul className="places">
                {places.map(({ destination }) => (
                  <li key={destination}>
                    <button type="button" onClick={() => navigate(signUpFor(destination.trim()))}>
                      {destination.split(",")[0]}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </main>

      <footer className="land-end">
        <Link href={planTo} className="btn">
          Plan a trip
        </Link>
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
