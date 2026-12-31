import { Empty } from "@/components/page/PageParts";
import { tripStyleName } from "@shared/tripStyles";
import { Button } from "@/components/ui/button";
import { DietCheck } from "@/components/DietCheck";
import { slotOf } from "@shared/dietCheck";
import { SpotTime, sortByTime } from "@/components/room/RoomParts";
import {
  PlacesEditor,
  placesProblem,
  toPlaces,
  type CityRow,
} from "@/components/trip/PlacesEditor";
import { citiesText } from "@/lib/importedTrip";
import { PLACES_MAX } from "@shared/constants";
import { cityLine, placeOn, routeLine, short } from "@shared/places";

interface ImportPlanPreviewProps {
  /** What was read. `cities` when there are several, `others` the ones past the limit. */
  plan: any;
  money: (amount: number) => string;
  currency?: string;
  people?: number;
  isCreating: boolean;
  onChange: (plan: any) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

const BRACKET: Record<string, string> = { budget: "Easy on the wallet", premium: "Treat yourself" };

// The parser can leave out any field, so nothing here is assumed to exist.
function DayPlan({
  day,
  index,
  money,
  destination,
  city,
  onStop,
}: {
  day: any;
  index: number;
  money: ImportPlanPreviewProps["money"];
  destination?: string;
  /** Which city it's in, on a trip with several. */
  city: string;
  onStop: (old: any, next: any) => void;
}) {
  const stops: any[] = Array.isArray(day.activities) ? sortByTime(day.activities) : [];
  const leave = day.departureReminder;
  return (
    <section className="plan-day">
      <header className="flex-wrap">
        <h2>Day {day.day || index + 1}</h2>
        <p className="plan-date">{[city || day.location, day.theme].filter(Boolean).join(", ")}</p>
      </header>
      {day.headlineExperience && <p className="mt-1 font-semibold">{day.headlineExperience}</p>}
      {day.weatherNote && <p className="text-muted-foreground">{day.weatherNote}</p>}
      {stops.length === 0 && (
        <p className="plan-empty">No stops found for this day. You can add them after saving.</p>
      )}
      <ol>
        {stops.map((act: any, i: number) => (
          <li key={act.id || i} className="spot">
            <SpotTime time={act.time} />
            <div className="min-w-0">
              <h3>{act.title || "Stop"}</h3>
              {act.whyVisit && <p className="spot-place">{act.whyVisit}</p>}
              {act.timeSensitive && act.timeNote && <p className="font-semibold">{act.timeNote}</p>}
              {act.localTip && <p className="spot-facts">Tip: {act.localTip}</p>}
              {Number(act.cost || act.entryFee) > 0 && (
                <p className="spot-facts">Costs about {money(Number(act.cost || act.entryFee))}</p>
              )}
              <DietCheck
                stop={act}
                destination={destination}
                onReplace={(next) => onStop(act, { ...slotOf(act), ...next })}
                onFine={() => onStop(act, { ...act, dietCheck: undefined })}
              />
            </div>
          </li>
        ))}
      </ol>
      {leave && (
        <p className="next-stop">
          <strong>
            {[leave.departBy && `Leave by ${leave.departBy}`, leave.transport]
              .filter(Boolean)
              .join(", ")}
          </strong>
          {leave.note && <span className="block">{leave.note}</span>}
        </p>
      )}
    </section>
  );
}

/** What Atlas understood from a pasted plan, checked before it becomes a trip. */
export function ImportPlanPreview({
  plan,
  money,
  currency = "INR",
  people = 1,
  isCreating,
  onChange,
  onConfirm,
  onCancel,
}: ImportPlanPreviewProps) {
  const days = Array.isArray(plan?.itinerary) ? plan.itinerary : [];
  const count = plan?.days || days.length;
  const rows: CityRow[] = plan?.cities ?? [];
  const places = toPlaces(rows);
  const problem = rows.length ? placesProblem(rows, days.length) : "";
  const route = { destination: places[0]?.name ?? "", days: days.length, places };
  const changeStop = (old: any, next: any) =>
    onChange({
      ...plan,
      itinerary: days.map((d: any) => ({
        ...d,
        activities: d.activities?.map((a: any) => (a === old ? next : a)),
      })),
    });
  return (
    <div className="pt-6">
      <h2>Is this right?</h2>
      <p className="mt-1">
        {[
          routeLine(route) || places[0]?.name || plan?.destination,
          `${count} ${count === 1 ? "day" : "days"}`,
          `${tripStyleName({ travelStyle: plan?.tripStyle })} trip`,
          BRACKET[plan?.budgetBracket],
        ]
          .filter(Boolean)
          .join(", ")}
      </p>
      {plan?.notes && <p className="mt-2 text-muted-foreground">{plan.notes}</p>}
      {rows.length > 0 && (
        <fieldset className="mt-6" data-testid="import-cities">
          <legend className="font-semibold">Which days are in which city?</legend>
          <p className="mb-3 mt-1 text-muted-foreground">
            The days stay in the order you pasted. You can move a city after saving.
          </p>
          {plan.others?.length > 0 && citiesText(rows) === plan.asRead && (
            <p className="mb-3 font-semibold" data-testid="import-others">
              A trip can have {PLACES_MAX} cities, so the days in{" "}
              {plan.others.map(short).join(", ")} are under {short(places[places.length - 1].name)}.
              No day or stop is left out.
            </p>
          )}
          <PlacesEditor
            rows={rows}
            onChange={(cities) => onChange({ ...plan, cities })}
            currency={currency}
            people={people}
            planned
          />
          {problem && (
            <p role="alert" className="mt-3 font-semibold" data-testid="cities-problem">
              {problem}
            </p>
          )}
        </fieldset>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <Button
          type="button"
          onClick={onConfirm}
          disabled={isCreating || !!problem}
          data-testid="button-save-import"
        >
          {isCreating ? "Saving your trip" : "Save this trip"}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isCreating}>
          Start over
        </Button>
      </div>

      {days.every((d: any) => !d.activities?.length) && (
        <Empty trail title="No stops found" testId="import-empty">
          The dates and places came through, but no stops. Save it and add them, or start over and
          paste a fuller plan.
        </Empty>
      )}
      {days.map((day: any, i: number) => (
        <DayPlan
          money={money}
          key={i}
          day={day}
          index={i}
          city={problem ? "" : cityLine(route, i) || short(route.destination)}
          destination={rows.length ? placeOn(route, i).name : plan?.destination}
          onStop={changeStop}
        />
      ))}

      {plan?.bookingPriorities?.length > 0 && (
        <section className="mt-8">
          <h2>Book these first</h2>
          <ul className="rows mt-2">
            {plan.bookingPriorities.map((b: any, i: number) => (
              <li key={i} className="py-3">
                <h3>{b.item || "Booking"}</h3>
                <p className="text-muted-foreground">
                  {[b.reason, b.urgency].filter(Boolean).join(" ")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {plan?.packingNotes?.length > 0 && (
        <section className="mt-8">
          <h2>What to pack</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {plan.packingNotes.map((p: string, i: number) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
