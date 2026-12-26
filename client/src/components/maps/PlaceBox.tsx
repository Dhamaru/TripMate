import { useState } from "react";
import { PlaceSearchDropdown, usePlaceSearchKeys } from "@/components/PlaceSearchDropdown";
import { Input } from "@/components/ui/input";
import { ORS_CREDIT } from "@/hooks/useLiveDirections";
import { startsWithNumber, useNearbyPlaces } from "@/hooks/useNearbyPlaces";
import type { Coords } from "@/hooks/useUserLocation";
import type { FoundPlace } from "@/lib/leafletMap";

interface Props {
  id?: string;
  label?: string;
  placeholder: string;
  value: string;
  onChange: (text: string) => void;
  onPick: (place: FoundPlace) => void;
  /** Where to look first, and which country to look in. */
  near: Coords | null | undefined;
  onFocus?: () => void;
}

/** A search box that suggests places as you type, nearest first. */
export function PlaceBox({
  id,
  label,
  placeholder,
  value,
  onChange,
  onPick,
  near,
  onFocus,
}: Props) {
  const [open, setOpen] = useState(false);
  const { places, isLoading, problem } = useNearbyPlaces(open ? value : "", near);
  const pick = (p: { id: string }) => {
    const place = places.find((x) => x.id === p.id);
    if (!place) return;
    setOpen(false);
    onChange(place.name);
    onPick({
      lat: place.location.lat,
      lon: place.location.lng,
      name: place.name,
      address: place.address ?? "",
      rough: place.rough || startsWithNumber(value),
    });
  };
  // Until the list matches what's typed, Enter is the form's own search.
  const keys = usePlaceSearchKeys(isLoading ? [] : places, open, pick, () => setOpen(false));

  return (
    <div className="relative min-w-0 flex-1">
      <Input
        id={id}
        name="place"
        aria-label={label}
        autoComplete="off"
        maxLength={200}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={onFocus}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!keys.onKeyDown(e) && e.key === "Enter") setOpen(false);
        }}
        data-testid="place-box"
      />
      <PlaceSearchDropdown
        suggestions={places}
        isLoading={isLoading}
        visible={open}
        activeIndex={keys.activeIndex}
        onSelect={pick}
        footer={places.length > 0 && <p className="map-credit px-4 py-2">{ORS_CREDIT}</p>}
      />
      {open && problem && (
        <p className="mt-1.5 text-muted-foreground" role="status">
          {problem}
        </p>
      )}
    </div>
  );
}
