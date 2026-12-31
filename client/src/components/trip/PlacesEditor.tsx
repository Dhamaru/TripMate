import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { nanoid } from "nanoid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/page/PageParts";
import { PlaceSearchDropdown, usePlaceSearchKeys } from "@/components/PlaceSearchDropdown";
import { usePlaceSuggestions, type PlaceSuggestion } from "@/hooks/usePlaceSuggestions";
import { getCurrencySymbol } from "@/lib/currency";
import { PLACES_MAX } from "@shared/constants";
import { keepFares, sameCity, short, type Place } from "@shared/places";
import "./places.css";

/** A city as it's being typed. */
export interface CityRow {
  id: string;
  name: string;
  days: string;
  fare: string;
}

export const newRow = (over: Partial<CityRow> = {}): CityRow => ({
  id: nanoid(8),
  name: "",
  days: "",
  fare: "",
  ...over,
});
export const toRows = (places: Place[]): CityRow[] =>
  places.map((p) => ({
    ...p,
    days: String(p.days),
    fare: p.fare === undefined ? "" : `${p.fare}`,
  }));
export const toPlaces = (rows: CityRow[]): Place[] =>
  rows.map((r, i) => ({
    id: r.id,
    name: r.name.trim(),
    days: Math.floor(Number(r.days)) || 0,
    ...(i && r.fare.trim() !== "" && Number(r.fare) >= 0 ? { fare: Number(r.fare) } : {}),
  }));

/**
 * What's still wrong with the list, in words for the person filling it in. "" when it's fine.
 * `planDays`: the days of a plan that's already written, which the cities have to share out.
 */
export function placesProblem(rows: CityRow[], planDays?: number): string {
  const places = toPlaces(rows);
  if (places.some((p) => !p.name)) return "Name every city, or remove the empty one.";
  if (places.some((p) => p.days < 1)) return "Give every city at least one day.";
  const total = places.reduce((n, p) => n + p.days, 0);
  if (total > 365) return "A trip can be up to 365 days.";
  if (planDays !== undefined && total !== planDays)
    return `The plan has ${planDays} ${planDays === 1 ? "day" : "days"}, and the cities add up to ${total}.`;
  if (rows.some((r, i) => i && Number(r.fare) < 0)) return "A fare can't be less than zero.";
  const twice = places.find((p, i) => i && sameCity(p.name, places[i - 1].name));
  return twice ? `${short(twice.name)} is there twice in a row. Give it more days instead.` : "";
}

/** The rows after a move, a removal or a new name. A fare goes once its journey is another one. */
function settle(before: CityRow[], next: CityRow[]): CityRow[] {
  const kept = keepFares(toPlaces(before), toPlaces(next));
  return next.map((r, i) => (kept[i].fare === undefined ? { ...r, fare: "" } : r));
}

export function PlacesEditor({
  rows,
  onChange,
  currency,
  people,
  planned,
}: {
  rows: CityRow[];
  onChange: (rows: CityRow[]) => void;
  currency: string;
  people: number;
  /** The days are written already: the list only says which city each one is in. */
  planned?: boolean;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [said, setSaid] = useState("");
  const total = rows.reduce((n, r) => n + (Math.floor(Number(r.days)) || 0), 0);
  const called = (r: CityRow, i: number) => short(r.name) || `city ${i + 1}`;

  /** After the list has redrawn, or the button that had focus is gone. */
  const focus = (selector: string) =>
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(selector)?.focus());

  const move = (i: number, by: 1 | -1) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(settle(rows, next));
    setSaid(`${called(rows[i], i)} is now number ${i + by + 1} of ${rows.length}.`);
    const edge = by < 0 ? i + by === 0 : i + by === rows.length - 1;
    focus(`[data-city="${rows[i].id}"] [data-move="${edge ? -by : by}"]`);
  };
  const remove = (i: number) => {
    const left = rows.filter((_, n) => n !== i);
    // Its days are still in the plan, so the city next to it takes them.
    const heir = rows[i - 1] ?? rows[1];
    const both = `${(Number(heir.days) || 0) + (Number(rows[i].days) || 0)}`;
    const next = planned ? left.map((r) => (r === heir ? { ...r, days: both } : r)) : left;
    onChange(settle(rows, next));
    setSaid(`${called(rows[i], i)} removed.`);
    focus(`[data-city="${(rows[i + 1] ?? rows[i - 1]).id}"] input`);
  };
  const add = () => {
    const row = newRow({ days: "1" });
    onChange([...rows, row]);
    focus(`[data-city="${row.id}"] input`);
  };

  return (
    <div data-testid="places-editor">
      <ol className="cities" ref={list}>
        {rows.map((r, i) => (
          <li key={r.id} data-city={r.id} data-testid={`city-${i}`}>
            <CityName
              row={r}
              n={i + 1}
              onName={(name) => onChange(rows.map((x, n) => (n === i ? { ...x, name } : x)))}
              onRenamed={(old) =>
                onChange(
                  settle(
                    rows.map((x, n) => (n === i ? { ...x, name: old } : x)),
                    rows,
                  ),
                )
              }
            />
            <div className="trip-form-pair">
              <Field id={`city-days-${r.id}`} label="Days">
                <Input
                  id={`city-days-${r.id}`}
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="365"
                  value={r.days}
                  onChange={(e) =>
                    onChange(rows.map((x, n) => (n === i ? { ...x, days: e.target.value } : x)))
                  }
                  data-testid={`input-city-days-${i}`}
                />
              </Field>
              {i > 0 && (
                <Field
                  id={`city-fare-${r.id}`}
                  label={`Fare from ${called(rows[i - 1], i - 1)} (${getCurrencySymbol(currency)})`}
                >
                  <Input
                    id={`city-fare-${r.id}`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    placeholder="Not known yet"
                    value={r.fare}
                    onChange={(e) =>
                      onChange(rows.map((x, n) => (n === i ? { ...x, fare: e.target.value } : x)))
                    }
                    data-testid={`input-city-fare-${i}`}
                  />
                </Field>
              )}
            </div>
            {rows.length > 1 && (
              <div className="city-tools">
                {(planned ? [] : ([-1, 1] as const)).map((by) => (
                  <button
                    key={by}
                    type="button"
                    className="btn btn-sm btn-icon"
                    data-move={by}
                    aria-label={`Move ${called(r, i)} ${by < 0 ? "earlier" : "later"}`}
                    disabled={!rows[i + by]}
                    onClick={() => move(i, by)}
                    data-testid={`button-city-${by < 0 ? "up" : "down"}-${i}`}
                  >
                    {by < 0 ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  aria-label={`Remove ${called(r, i)}`}
                  onClick={() => remove(i)}
                  data-testid={`button-city-remove-${i}`}
                >
                  <X aria-hidden />
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
      <p role="status" className="sr-only">
        {said}
      </p>
      {rows.length < PLACES_MAX && (
        <Button type="button" variant="outline" onClick={add} data-testid="button-add-city">
          Add another city
        </Button>
      )}
      <p className="mt-3 text-muted-foreground" data-testid="cities-total">
        {total} {total === 1 ? "day" : "days"} in all.
        {rows.length > 1 &&
          ` The day you travel counts for the city you arrive in. ${
            people > 1 ? `Fares are for all ${people} of you. ` : ""
          }Leave a fare blank if you don't know it yet.`}
      </p>
    </div>
  );
}

function CityName({
  row,
  n,
  onName,
  onRenamed,
}: {
  row: CityRow;
  n: number;
  onName: (name: string) => void;
  /** They've finished, and it's another city now. */
  onRenamed: (old: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const was = useRef(row.name);
  const { suggestions, isLoading } = usePlaceSuggestions(open ? row.name : "", undefined, "city");
  const pick = (place: PlaceSuggestion) => {
    onName(place.name || place.display_name?.split(",")[0] || "");
    setOpen(false);
  };
  const keys = usePlaceSearchKeys(suggestions, open, pick, () => setOpen(false), isLoading);
  const finish = () => {
    if (was.current.trim() && !sameCity(was.current, row.name)) onRenamed(was.current);
    was.current = row.name;
  };
  return (
    <Field id={`city-name-${row.id}`} label={n === 1 ? "First city" : `City ${n}`}>
      <div className="relative">
        <Input
          id={`city-name-${row.id}`}
          type="text"
          autoComplete="off"
          placeholder="City or region"
          maxLength={200}
          value={row.name}
          onFocus={() => (was.current = row.name)}
          onChange={(e) => {
            onName(e.target.value);
            setOpen(e.target.value.trim().length >= 3);
          }}
          onKeyDown={(e) => {
            // Enter can save the form without leaving the box.
            if (e.key === "Enter") finish();
            keys.onKeyDown(e);
          }}
          onBlur={() => {
            setTimeout(() => setOpen(false), 150);
            finish();
          }}
          data-testid={`input-city-${n - 1}`}
        />
        <PlaceSearchDropdown
          suggestions={suggestions}
          isLoading={isLoading}
          visible={open}
          activeIndex={keys.activeIndex}
          onSelect={pick}
        />
      </div>
    </Field>
  );
}
