import { useCallback, useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { handPicked } from "@shared/handPicked";
import { PhotoCredit } from "@/components/room/RoomParts";
import { destinationPhoto } from "@/lib/destinationPhoto";
import goaTall from "@/assets/destinations/goa-tall.webp";
import jaipurTall from "@/assets/destinations/jaipur-tall.webp";
import manaliTall from "@/assets/destinations/manali-tall.webp";
import parisTall from "@/assets/destinations/paris-tall.webp";
import tokyoTall from "@/assets/destinations/tokyo-tall.webp";

/** The opening's places, each with its own crop for phones held upright. */
const TALL: Record<string, string> = {
  Jaipur: jaipurTall,
  Goa: goaTall,
  Paris: parisTall,
  Manali: manaliTall,
  Tokyo: tokyoTall,
};
export const SLIDES = Object.keys(TALL);

const EVERY = 5000;
const FADE = 1000;
/** How long before its turn the next photo starts to load. */
const AHEAD = 2000;

const still = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const UPRIGHT = "(max-width: 700px) and (orientation: portrait)";
function useUpright() {
  const [upright, setUpright] = useState(() => window.matchMedia?.(UPRIGHT).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(UPRIGHT);
    const look = () => setUpright(query.matches);
    query?.addEventListener("change", look);
    return () => query?.removeEventListener("change", look);
  }, []);
  return upright;
}

// The photo rises out of the dark once per visit, not on every return here.
let risen = false;

/**
 * Which photo shows. `typed` is a place someone is naming: its photo comes up
 * if we have one, and the slides wait while `busy`.
 */
export function useLeadPhotos(typed: string, busy: boolean) {
  const [calm] = useState(still);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [shown, setShown] = useState(SLIDES[0]);
  const [last, setLast] = useState("");
  // The next photo loads unseen, and takes over once it's both loaded and due.
  const [next, setNext] = useState("");
  const [due, setDue] = useState(false);
  const [loaded, setLoaded] = useState<readonly string[]>([]);
  const [failed, setFailed] = useState<readonly string[]>([]);

  useEffect(() => {
    const look = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);

  const go = useCallback((place: string) => {
    setNext(place);
    setDue(true);
  }, []);

  const found = handPicked(typed);
  const own = found ? found[0].toUpperCase() + found.slice(1) : "";
  useEffect(() => {
    if (own) go(own);
  }, [own, go]);

  const running = !calm && !paused && !hidden && !busy;
  useEffect(() => {
    if (!running || due) return;
    const i = SLIDES.indexOf(shown);
    const order = [...SLIDES.slice(i + 1), ...SLIDES.slice(0, Math.max(0, i))];
    const following = order.find((p) => !failed.includes(p));
    if (!following) return;
    const load = setTimeout(() => setNext(following), EVERY - AHEAD);
    const turn = setTimeout(() => setDue(true), EVERY);
    return () => {
      clearTimeout(load);
      clearTimeout(turn);
    };
  }, [running, shown, due, failed]);

  useEffect(() => {
    if (!due || !next) return;
    if (next !== shown) {
      if (!loaded.includes(next)) return;
      setLast(shown);
      setShown(next);
    }
    setNext("");
    setDue(false);
  }, [due, next, shown, loaded]);

  useEffect(() => {
    if (!last) return;
    const gone = setTimeout(() => setLast(""), FADE);
    return () => clearTimeout(gone);
  }, [last, shown]);

  return {
    calm,
    paused,
    setPaused,
    running,
    shown,
    last,
    next,
    go,
    onLoad: (place: string) => setLoaded((l) => (l.includes(place) ? l : [...l, place])),
    onError: (place: string) => {
      setFailed((f) => [...f, place]);
      if (place !== next) return;
      setNext("");
      setDue(false);
    },
  };
}
type Slides = ReturnType<typeof useLeadPhotos>;

/** The photos themselves: the one showing, the one leaving, and the next while it loads. */
export function LeadPhotos({ slides }: { slides: Slides }) {
  const { shown, last, next, running, calm, onLoad, onError } = slides;
  const upright = useUpright();
  const [dark, setDark] = useState(!risen);
  const rise = () => {
    risen = true;
    setDark(false);
  };
  // In a fixed order, so React never moves a photo that is mid-fade.
  const places = [...new Set([last, shown, next])].filter(Boolean).sort();
  return (
    <div className="lead-photos" data-running={running || undefined}>
      {places.map((place) => {
        const photo = destinationPhoto(place);
        if (!photo) return null;
        const on = place === shown;
        const tall = upright ? TALL[place] : undefined;
        return (
          <img
            key={place}
            className={`lead-photo${on && dark ? " lead-dark" : ""}${calm ? "" : " lead-zoom"}`}
            data-place={place}
            data-on={on || undefined}
            data-last={(place === last && !on) || undefined}
            onLoad={() => {
              onLoad(place);
              if (on) rise();
            }}
            onError={() => {
              onError(place);
              if (on) rise();
            }}
            // Chosen here, not with <source>: browsers fetched both crops. `src` goes last,
            // so none of them starts on it before reading the rest.
            sizes="100vw"
            srcSet={tall ?? `${photo.sm} 1100w, ${photo.lg} 1600w`}
            src={tall ?? photo.sm}
            alt={on ? photo.alt : ""}
            style={{ objectPosition: photo.focus }}
          />
        );
      })}
    </div>
  );
}

/** Place name, credit, and the dots. Every caption holds its space, so nothing above moves. */
export function LeadControls({ slides }: { slides: Slides }) {
  const { shown, calm, paused, setPaused, go } = slides;
  const captions = SLIDES.includes(shown) ? SLIDES : [...SLIDES, shown];
  return (
    <div className="lead-foot">
      <div className="lead-captions">
        {(calm ? [shown] : captions).map((place) => {
          const photo = destinationPhoto(place);
          return (
            photo && (
              <div key={place} data-on={place === shown || undefined} data-testid="lead-caption">
                <strong>{place}</strong>
                <PhotoCredit photo={photo} />
              </div>
            )
          );
        })}
      </div>
      {!calm && (
        <div className="lead-dots" role="group" aria-label="Photos">
          {SLIDES.map((place) => (
            <button
              key={place}
              type="button"
              aria-label={`Show ${place}`}
              aria-current={place === shown || undefined}
              onClick={() => go(place)}
              data-testid={`lead-dot-${place}`}
            />
          ))}
          <button
            type="button"
            className="lead-pause"
            aria-label={paused ? "Play the photos" : "Pause the photos"}
            onClick={() => setPaused(!paused)}
            data-testid="lead-pause"
          >
            {paused ? <Play aria-hidden size={20} /> : <Pause aria-hidden size={20} />}
          </button>
        </div>
      )}
    </div>
  );
}
