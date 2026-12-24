// Task 7 — Chat header with clear and close actions
import { useAgentStore, useTripStore } from "../../store";
import { X } from "lucide-react";

interface Props {
  onClose: () => void;
}

export function ChatHeader({ onClose }: Props) {
  const clearConversation = useAgentStore((s) => s.clearConversation);
  const currentTripId = useAgentStore((s) => s.context.currentTripId);
  const currentTrip = useTripStore((s) => s.currentTrip);
  // Chat history is now per-trip and this same floating panel appears on
  // every page — without this, switching from planning "Kerala Trip" to
  // "Goa Trip" silently swaps the conversation's contents with nothing
  // visibly signalling why, which reads as Atlas randomly forgetting
  // things rather than a deliberate, separate thread.
  const threadLabel =
    currentTripId && currentTrip?.id === currentTripId
      ? currentTrip.destination
      : "No trip open";
  return (
    <div className="chat-head">
      <div className="min-w-0 flex-1">
        <h2>Atlas</h2>
        <p className="truncate text-muted-foreground">{threadLabel}</p>
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={clearConversation}
        aria-label="Clear conversation"
      >
        Clear
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm btn-icon"
        onClick={onClose}
        aria-label="Close Atlas"
      >
        <X aria-hidden />
      </button>
    </div>
  );
}
