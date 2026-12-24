import { Minus, Plus } from "lucide-react";

interface QuantityControlProps {
  quantity: number;
  onChange: (newQuantity: number) => void;
  label: string;
  min?: number;
  max?: number;
}

export function QuantityControl({
  quantity,
  onChange,
  label,
  min = 1,
  max = 99,
}: QuantityControlProps) {
  return (
    <div className="pack-quantity" role="group" aria-label={`How many: ${label}`}>
      <button
        type="button"
        aria-label="One fewer"
        onClick={() => onChange(quantity - 1)}
        disabled={quantity <= min}
      >
        <Minus size={18} aria-hidden="true" />
      </button>
      <output>{quantity}</output>
      <button
        type="button"
        aria-label="One more"
        onClick={() => onChange(quantity + 1)}
        disabled={quantity >= max}
      >
        <Plus size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
