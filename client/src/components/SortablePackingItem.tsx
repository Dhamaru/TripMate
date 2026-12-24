import { Reorder, useDragControls } from "framer-motion";
import { Check, GripVertical, X } from "lucide-react";
import type { IPackingListItem } from "@shared/schema";
import { QuantityControl } from "./QuantityControl";

interface SortablePackingItemProps {
  item: IPackingListItem;
  /** Shows the handle, quantity and remove controls. */
  editing: boolean;
  onToggle: () => void;
  onDelete: () => void;
  onQuantity: (quantity: number) => void;
  onMove: (by: -1 | 1) => void;
}

export function SortablePackingItem({
  item,
  editing,
  onToggle,
  onDelete,
  onQuantity,
  onMove,
}: SortablePackingItemProps) {
  const controls = useDragControls();
  const quantity = item.quantity || 1;
  const why = item.weatherDriven ? "for the weather" : item.activityDriven ? "for your plans" : "";

  return (
    <Reorder.Item value={item} dragListener={false} dragControls={controls} className="pack-item">
      {editing && (
        <button
          type="button"
          className="pack-grip"
          aria-label={`Move ${item.name}. Drag, or use the up and down arrows.`}
          onPointerDown={(e) => controls.start(e)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            onMove(e.key === "ArrowUp" ? -1 : 1);
          }}
        >
          <GripVertical size={20} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        role="checkbox"
        aria-checked={item.packed}
        className="pack-tick"
        onClick={onToggle}
      >
        <span className="pack-box" aria-hidden="true">
          {item.packed && <Check size={20} strokeWidth={3} />}
        </span>
        <span className="pack-name">
          {item.name}
          {(why || (!editing && quantity > 1)) && (
            <small>
              {[!editing && quantity > 1 && `${quantity} of them`, why].filter(Boolean).join(", ")}
            </small>
          )}
        </span>
      </button>
      {editing && (
        <>
          <QuantityControl quantity={quantity} onChange={onQuantity} label={item.name} />
          {item.is_mandatory ? (
            <span className="w-11" />
          ) : (
            <button
              type="button"
              className="pack-grip"
              aria-label={`Remove ${item.name}`}
              onClick={onDelete}
            >
              <X size={20} aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </Reorder.Item>
  );
}
