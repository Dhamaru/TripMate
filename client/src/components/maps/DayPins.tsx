import type { CSSProperties } from "react";
import { dayInk, isPlaced, shortDate, stopLine, type MapDay, type MapStop } from "@/lib/mapStops";
import "../maps.css";

export type ShownDay = number | "all";

const Chip = ({ label, ink }: { label: string | number; ink?: string }) => (
  <span
    aria-hidden
    className={`map-pin${ink ? " map-pin-small" : ""}`}
    style={ink ? ({ background: ink } as CSSProperties) : undefined}
  >
    {label}
  </span>
);

/** Day 1, Day 2 and All days, each with its date. */
export function DayButtons({
  days,
  shown,
  onPick,
}: {
  days: MapDay[];
  shown: ShownDay;
  onPick: (day: ShownDay) => void;
}) {
  if (days.length < 2) return null;
  const from = shortDate(days[0].date);
  const to = shortDate(days[days.length - 1].date);
  return (
    <div
      role="group"
      aria-label="Days on the map"
      className="-m-1 mt-3 flex gap-2 overflow-x-auto p-1"
      data-testid="map-days"
    >
      {[...days.keys(), "all" as const].map((d) => {
        const date = d === "all" ? from && to && `${from} to ${to}` : shortDate(days[d].date);
        return (
          <button
            key={d}
            type="button"
            className="btn btn-sm map-day-button"
            aria-pressed={d === shown}
            onClick={() => onPick(d)}
            data-testid={`map-day-${d === "all" ? d : d + 1}`}
          >
            <span>{d === "all" ? "All days" : `Day ${d + 1}`}</span>
            {date && <small>{date}</small>}
          </button>
        );
      })}
    </div>
  );
}

/** What each colour is, for All days. The pins carry the same D1, D2. */
function DayLegend({ days }: { days: MapDay[] }) {
  return (
    <ul className="map-legend" aria-label="Which pin is which day" data-testid="map-legend">
      {days.map(
        (d, i) =>
          d.stops.some(isPlaced) && (
            <li key={i}>
              <Chip label={`D${i + 1}`} ink={dayInk(i)} />
              Day {i + 1}
            </li>
          ),
      )}
    </ul>
  );
}

/** Under the map: what the pins mean, then the same stops as a list. */
export function DayStops({
  days,
  shown,
  picked,
  onPick,
}: {
  days: MapDay[];
  shown: ShownDay;
  /** Keys of the stops whose pin is open. */
  picked: string[];
  onPick: (stop: MapStop) => void;
}) {
  const all = shown === "all";
  const stops = all ? days.flatMap((d) => d.stops) : (days[shown]?.stops ?? []);
  const unplaced = stops.filter((s) => !isPlaced(s)).length;
  return (
    <>
      {all && <DayLegend days={days} />}
      <p className="mt-3 text-muted-foreground" aria-live="polite" data-testid="map-note">
        {stops.length === unplaced
          ? `Nothing to show for ${all ? "this trip" : `day ${shown + 1}`} yet.`
          : all
            ? "Each pin says its day."
            : "Pins are numbered in the order you visit them. The line shows that order, not the road."}
        {unplaced > 0 &&
          ` ${unplaced} ${unplaced === 1 ? "stop has" : "stops have"} no location, so ${unplaced === 1 ? "it isn't" : "they aren't"} on the map.`}
      </p>
      {stops.length > 0 && (
        <ol className="map-list" aria-label="Stops on the map" data-testid="map-list">
          {stops.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                aria-current={picked.includes(s.key) || undefined}
                disabled={!isPlaced(s)}
                onClick={() => onPick(s)}
                data-testid={`map-stop-${s.key}`}
              >
                <Chip
                  label={all ? `D${s.dayIndex + 1}` : s.order}
                  ink={all ? dayInk(s.dayIndex) : undefined}
                />
                <span>
                  <strong>{s.name}</strong>
                  <small>
                    {stopLine(s)}
                    {!isPlaced(s) && ". No location"}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
