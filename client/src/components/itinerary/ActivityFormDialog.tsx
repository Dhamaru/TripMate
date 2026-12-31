import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getCurrencySymbol } from "@/lib/currency";
import { usePlaceSuggestions, type PlaceSuggestion } from "@/hooks/usePlaceSuggestions";
import { useTripDestinationCoords } from "@/hooks/useTripDestinationCoords";
import { PlaceSearchDropdown, usePlaceSearchKeys } from "@/components/PlaceSearchDropdown";
import { Field } from "@/components/page/PageParts";
import { toInputTime, fromInputTime } from "@/lib/time";

interface ActivityFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activity?: any; // Edit mode if activity is provided
  dayIndex: number;
  /** Rejects when it didn't save, so the form can stay open. */
  onSave: (activity: any, toDayIndex?: number) => Promise<void>;
  /** How many days there are to move an existing stop between. */
  dayCount?: number;
  currency?: string;
  // Biases the location search toward this trip's city — searching for
  // "restaurants" while planning a Tokyo trip should surface Tokyo
  // restaurants first, not whatever's nearest to wherever the planner
  // physically is right now.
  destination?: string;
  /** Time a new activity starts at — the end of the day's last activity, so it lands in order. */
  defaultTime?: string;
}

const emptyStop = (time: string) => ({
  title: "",
  time,
  placeName: "",
  address: "",
  type: "sightseeing",
  cost: 0,
  entryFee: 0,
  duration_minutes: 60,
  lat: undefined as number | null | undefined,
  lon: undefined as number | null | undefined,
  from: "",
  to: "",
  notes: "",
});

const stopFields = (activity: any): ReturnType<typeof emptyStop> => ({
  title: activity.title || "",
  time: activity.time || "", // none stays none
  placeName: activity.placeName || "",
  address: activity.address || "",
  type: activity.type || "sightseeing",
  cost: activity.cost || 0,
  entryFee: activity.entryFee || 0,
  duration_minutes: activity.duration_minutes || 60,
  lat: activity.lat ?? activity.latitude,
  lon: activity.lon ?? activity.lng ?? activity.longitude,
  from: activity.from || "",
  to: activity.to || "",
  notes: activity.notes || "",
});

export function ActivityFormDialog({
  open,
  onOpenChange,
  activity,
  dayIndex,
  dayCount = 1,
  onSave,
  currency,
  destination,
  defaultTime = "09:00 AM",
}: ActivityFormDialogProps) {
  const [formData, setFormData] = useState(() => emptyStop(defaultTime));

  const [toDay, setToDay] = useState(dayIndex);
  const [searchTerm, setSearchTerm] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const biasCoords = useTripDestinationCoords(destination);
  const { suggestions, isLoading: isSearching } = usePlaceSuggestions(
    showSuggestions ? searchTerm : "",
    biasCoords,
  );

  // Pre-fill form if editing
  useEffect(() => {
    setToDay(dayIndex);
    if (activity) {
      setFormData(stopFields(activity));
      setSearchTerm(activity.placeName || "");
    } else {
      // Reset for create mode
      setFormData(emptyStop(defaultTime));
      setSearchTerm("");
    }
    setShowSuggestions(false);
    // defaultTime moves when a friend adds a stop, which must not wipe what's being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity, open, dayIndex]);

  const handleSearch = (val: string) => {
    setSearchTerm(val);
    setShowSuggestions(val.trim().length >= 3);
  };

  const selectPlace = (place: PlaceSuggestion) => {
    const name = place.name || place.display_name?.split(",")[0] || "";
    const addr = place.display_name || "";

    setFormData((prev) => ({
      ...prev,
      placeName: name,
      address: addr,
      // null, not missing: a missing one leaves the last place's pin on the map.
      lat: place.location?.lat ?? null,
      lon: place.location?.lng ?? null,
      title: prev.title || `Visit ${name}`,
    }));

    setSearchTerm(name);
    setShowSuggestions(false);
  };
  const placeKeys = usePlaceSearchKeys(
    suggestions,
    showSuggestions,
    selectPlace,
    () => setShowSuggestions(false),
    isSearching,
  );

  const [saving, setSaving] = useState(false);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim() || saving) return;
    setSaving(true);
    try {
      if (activity) {
        // Only what was changed: a friend may have changed the rest since this opened.
        const before: Record<string, unknown> = stopFields(activity);
        const changed = Object.fromEntries(
          Object.entries(formData).filter(([key, value]) => value !== before[key]),
        );
        if ("lat" in changed || "lon" in changed)
          Object.assign(changed, { lat: formData.lat, lon: formData.lon });
        if (toDay !== dayIndex || Object.keys(changed).length) await onSave(changed, toDay);
      } else await onSave(formData);
      onOpenChange(false);
    } catch {
      // The save already said why; keep what was typed.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] flex-col">
        <DialogHeader>
          <DialogTitle>{activity ? "Edit stop" : `Add a stop to day ${dayIndex + 1}`}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          {/* Outside the scrolling body: an overflow parent would clip the
              suggestion list, and a phone in landscape has little height. */}
          <div className="relative shrink-0 pb-4">
            <Label htmlFor="placeSearch">Find a place</Label>
            <Input
              id="placeSearch"
              value={searchTerm}
              onChange={(e) => handleSearch(e.target.value)}
              onKeyDown={placeKeys.onKeyDown}
              autoComplete="off"
              placeholder="Beach, cafe, fort"
            />
            <PlaceSearchDropdown
              suggestions={suggestions}
              isLoading={isSearching}
              visible={showSuggestions}
              activeIndex={placeKeys.activeIndex}
              onSelect={selectPlace}
            />
          </div>

          {/* The padding keeps focus rings from being clipped. */}
          <div className="-mx-1 grid min-h-0 content-start gap-4 overflow-y-auto border-t border-border px-1 py-4">
            <Field id="title" label="What are you doing?">
              <Input
                id="title"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                placeholder="Sunset at Chapora Fort"
                maxLength={120}
                required
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field id="time" label="Time">
                <Input
                  id="time"
                  type="time"
                  data-testid="input-activity-time"
                  value={toInputTime(formData.time)}
                  onChange={(e) =>
                    setFormData({ ...formData, time: fromInputTime(e.target.value) })
                  }
                />
              </Field>
              <Field id="duration" label="Minutes">
                <Input
                  id="duration"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={1440}
                  value={formData.duration_minutes}
                  onChange={(e) =>
                    setFormData({ ...formData, duration_minutes: parseInt(e.target.value) || 60 })
                  }
                />
              </Field>
            </div>

            {activity && dayCount > 1 && (
              <Field id="day" label="Day">
                <Select value={String(toDay)} onValueChange={(v) => setToDay(Number(v))}>
                  <SelectTrigger id="day" data-testid="select-activity-day">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: dayCount }, (_, i) => (
                      <SelectItem key={i} value={String(i)}>
                        Day {i + 1}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            <Field id="type" label="Kind of stop">
              <Select
                value={formData.type}
                onValueChange={(value) => setFormData({ ...formData, type: value })}
              >
                <SelectTrigger id="type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sightseeing">Sightseeing</SelectItem>
                  <SelectItem value="restaurant">Food</SelectItem>
                  <SelectItem value="hotel">Stay</SelectItem>
                  <SelectItem value="travel">Travel between places</SelectItem>
                  <SelectItem value="transport">Local transport</SelectItem>
                  <SelectItem value="shopping">Shopping</SelectItem>
                  <SelectItem value="other">Something else</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            {formData.type === "travel" && (
              <div className="grid grid-cols-2 gap-3">
                <Field id="travelFrom" label="From">
                  <Input
                    id="travelFrom"
                    value={formData.from}
                    onChange={(e) => setFormData({ ...formData, from: e.target.value })}
                    placeholder="Hyderabad"
                  />
                </Field>
                <Field id="travelTo" label="To">
                  <Input
                    id="travelTo"
                    value={formData.to}
                    onChange={(e) => setFormData({ ...formData, to: e.target.value })}
                    placeholder="Delhi"
                  />
                </Field>
              </div>
            )}

            <Field
              id="address"
              label="Address"
              hint={formData.lat ? "This place will show on the map." : undefined}
            >
              <Textarea
                id="address"
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                placeholder="Fills in when you pick a place"
                rows={2}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field
                id="cost"
                label={`Cost (${getCurrencySymbol(currency)})`}
                hint={
                  /^(hotel|travel|transport)$/.test(formData.type)
                    ? "For everyone"
                    : "For one person"
                }
              >
                <Input
                  id="cost"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={formData.cost}
                  onChange={(e) =>
                    setFormData({ ...formData, cost: parseFloat(e.target.value) || 0 })
                  }
                />
              </Field>
              <Field
                id="entryFee"
                label={`Entry fee (${getCurrencySymbol(currency)})`}
                hint="For one person"
              >
                <Input
                  id="entryFee"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={formData.entryFee}
                  onChange={(e) =>
                    setFormData({ ...formData, entryFee: parseFloat(e.target.value) || 0 })
                  }
                />
              </Field>
            </div>

            <Field id="notes" label="Notes">
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                placeholder="Anything the group should know"
                rows={2}
              />
            </Field>
          </div>

          {/* Outside the scrolling body so both stay in reach on short screens. */}
          <div className="flex shrink-0 gap-3 border-t border-border pt-4">
            <Button type="submit" className="flex-1" disabled={saving}>
              {saving ? "Saving" : activity ? "Save stop" : "Add stop"}
            </Button>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
