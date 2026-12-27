import { Still } from "@/components/page/PageParts";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import type { PlaceSuggestion } from "@/hooks/usePlaceSuggestions";

interface Props {
  suggestions: PlaceSuggestion[];
  isLoading: boolean;
  visible: boolean;
  onSelect: (place: PlaceSuggestion) => void;
  /** Keyboard-highlighted row, from usePlaceSearchKeys. */
  activeIndex?: number;
  className?: string;
  /** Said under the list, such as who the places come from. */
  footer?: ReactNode;
}

/**
 * Arrow/Enter/Escape handling for the input that owns a PlaceSearchDropdown.
 * Enter picks the highlighted suggestion (the first one if the user never
 * arrowed) instead of submitting the surrounding form with a half-typed
 * name like "Hyder". Returns handled=false when there's nothing to pick, so
 * a caller with its own Enter action (e.g. Emergency's search) can run it.
 */
export function usePlaceSearchKeys(
  suggestions: PlaceSuggestion[],
  visible: boolean,
  onSelect: (place: PlaceSuggestion) => void,
  onClose: () => void,
  isLoading = false,
) {
  const [activeIndex, setActiveIndex] = useState(-1);
  useEffect(() => setActiveIndex(-1), [suggestions, visible]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): boolean => {
    if (e.nativeEvent.isComposing) return false; // Enter confirming IME input
    if (visible && isLoading && e.key === "Enter") {
      // Suggestions on screen are for older text; don't pick one, and don't
      // submit the half-typed value either.
      e.preventDefault();
      return true;
    }
    const open = visible && suggestions.length > 0;
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((i) => (i + step + suggestions.length) % suggestions.length);
      return true;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      onSelect(suggestions[Math.max(activeIndex, 0)]);
      return true;
    }
    if (e.key === "Escape") {
      onClose();
      return true;
    }
    return false;
  };

  return { activeIndex, onKeyDown };
}

/**
 * Shared suggestions dropdown for every place-search input in the app —
 * one visual/behavioral implementation instead of a slightly different
 * copy per search bar. Absolutely positioned; the parent must be
 * `relative`.
 */
export function PlaceSearchDropdown({
  suggestions,
  isLoading,
  visible,
  onSelect,
  activeIndex = -1,
  className,
  footer,
}: Props) {
  if (!visible || (!isLoading && suggestions.length === 0)) return null;

  return (
    <div
      role="listbox"
      className={`rows absolute left-0 right-0 z-50 mt-1 max-h-[50svh] overflow-y-auto rounded border-2 border-input bg-popover text-popover-foreground ${className ?? ""}`}
    >
      {isLoading && suggestions.length === 0 ? (
        <Still small label="Looking for places" />
      ) : (
        suggestions.map((place, i) => (
          <button
            key={place.id}
            type="button"
            role="option"
            aria-selected={i === activeIndex}
            // Keeps focus in the input: the input's onBlur hides this list
            // after 150ms, which a slow tap could lose the race against.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSelect(place)}
            className={`block min-h-[48px] w-full px-4 py-2.5 text-left hover:bg-muted ${i === activeIndex ? "bg-muted" : ""}`}
          >
            <span className="block truncate font-semibold">
              {place.name || place.display_name?.split(",")[0]}
            </span>
            {place.address && (
              <span className="small block truncate text-muted-foreground">{place.address}</span>
            )}
          </button>
        ))
      )}
      {footer}
    </div>
  );
}
