import { Empty } from "@/components/page/PageParts";
import { tripStyleName } from "@shared/tripStyles";
import { Button } from "@/components/ui/button";
import { DietCheck } from "@/components/DietCheck";
import { slotOf } from "@shared/dietCheck";
import { SpotTime, sortByTime } from "@/components/room/RoomParts";

interface ImportPlanPreviewProps {
  plan: any;
  money: (amount: number) => string;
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
  onStop,
}: {
  day: any;
  index: number;
  money: ImportPlanPreviewProps["money"];
  destination?: string;
  onStop: (old: any, next: any) => void;
}) {
  const stops: any[] = Array.isArray(day.activities) ? sortByTime(day.activities) : [];
  const leave = day.departureReminder;
  return (
    <section className="plan-day">
      <header className="flex-wrap">
        <h2>Day {day.day || index + 1}</h2>
        <p className="plan-date">{[day.location, day.theme].filter(Boolean).join(", ")}</p>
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
  isCreating,
  onChange,
  onConfirm,
  onCancel,
}: ImportPlanPreviewProps) {
  const days = Array.isArray(plan?.itinerary) ? plan.itinerary : [];
  const count = plan?.days || days.length;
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
          plan?.destination,
          `${count} ${count === 1 ? "day" : "days"}`,
          `${tripStyleName({ travelStyle: plan?.tripStyle })} trip`,
          BRACKET[plan?.budgetBracket],
        ]
          .filter(Boolean)
          .join(", ")}
      </p>
      {plan?.notes && <p className="mt-2 text-muted-foreground">{plan.notes}</p>}
      <div className="mt-5 flex flex-wrap gap-3">
        <Button type="button" onClick={onConfirm} disabled={isCreating}>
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
          destination={plan?.destination}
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
