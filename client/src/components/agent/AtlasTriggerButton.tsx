import { useAgentStore } from "../../store";

/** Sits in the header of every screen, so it can never cover an action. */
export function AtlasTriggerButton() {
  const toggleChat = useAgentStore((s) => s.toggleChat);
  return (
    <button
      type="button"
      className="btn btn-sm gap-1"
      onClick={toggleChat}
      aria-label="Ask Atlas, the travel assistant (Ctrl+K)"
      title="Ask Atlas (Ctrl+K)"
      data-testid="button-atlas"
    >
      <span className="hidden sm:inline">Ask</span>Atlas
    </button>
  );
}
