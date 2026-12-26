import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { Field } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { destinationPhoto } from "@/lib/destinationPhoto";
import "./trips.css";

const PLACES = ["Goa", "Jaipur", "Manali", "Ooty", "Munnar"];
const planFor = (place: string) =>
  place ? `/app/planner?destination=${encodeURIComponent(place)}` : "/app/planner";

/** Name a place and plan it. `quiet` where another button is the highlighted one. */
export function PlaceForm({ label, quiet }: { label: string; quiet?: boolean }) {
  const [, navigate] = useLocation();
  const [place, setPlace] = useState("");
  const start = (e: FormEvent) => {
    e.preventDefault();
    navigate(planFor(place.trim()));
  };
  return (
    <form onSubmit={start} className="place-form">
      <Field id="home-destination" label={label}>
        <Input
          id="home-destination"
          value={place}
          autoComplete="off"
          placeholder="Goa, Hampi, Munnar"
          onChange={(e) => setPlace(e.target.value)}
          data-testid="home-destination"
        />
      </Field>
      <Button type="submit" variant={quiet ? "secondary" : "default"} data-testid="button-plan-it">
        Plan it
      </Button>
    </form>
  );
}

/** Home before there's a trip: name a place. */
export function WhereTo() {
  return (
    <div>
      <PlaceForm label="Name a place" />
      <p>Plan the days, share one link, and let everyone vote.</p>
    </div>
  );
}

/** Places to start from, as a wall of photos. */
export function PlaceWall() {
  const tiles = PLACES.map((name) => ({ name, photo: destinationPhoto(name)! }));

  return (
    <section>
      <ul className="place-tiles" aria-label="Places to start with">
        {tiles.map(({ name, photo }, i) => (
          <li key={name}>
            <Link href={planFor(name)} className="place-tile lit" data-testid={`tile-${name}`}>
              <img
                src={i === 0 ? photo.lg : photo.sm}
                alt=""
                style={{ objectPosition: photo.focus }}
              />
              <span>{name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="tile-credits">
        Photos, cropped:{" "}
        {tiles.map(({ name, photo }, i) => (
          <span key={name}>
            {i > 0 && ", "}
            <a href={photo.sourceUrl} target="_blank" rel="noreferrer">
              {name} by {photo.author}
            </a>{" "}
            {photo.licenseUrl ? (
              <a href={photo.licenseUrl} target="_blank" rel="noreferrer">
                {photo.license}
              </a>
            ) : (
              photo.license
            )}
          </span>
        ))}
      </p>
    </section>
  );
}
