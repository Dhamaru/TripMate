// Task 7 — Chat message list with auto-scroll
import { useEffect, useRef, useState } from "react";
import { useAgentStore } from "../../store";
import { ToolCallBadge } from "./ToolCallBadge";
import { TypingIndicator } from "./TypingIndicator";
import { MarkdownContent } from "./MarkdownContent";

const TRIP_STARTERS = [
  "What's the weather like for my trip?",
  "Build me a packing list for this trip and save it",
  "How is my budget looking?",
  "Suggest a few things to do at my destination",
];
const GENERIC_STARTERS = [
  "Help me plan a 3-day trip",
  "What should I pack for a beach vacation?",
  "Convert 100 USD to EUR",
  "Suggest a weekend itinerary for Tokyo",
];

export function ChatMessageList() {
  const {
    messages,
    isLoading,
    isHistoryLoading,
    confirmPendingAction,
    rejectPendingAction,
    pendingActionBusy,
    context,
    streamMessage,
  } = useAgentStore();
  const bottomRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const animatedElsRef = useRef<WeakSet<Element>>(new WeakSet());
  const [, setExpiryTick] = useState(0);
  const hasPendingConfirmation = messages.some((m) => m.pendingConfirmation);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const lastMessage = messages[messages.length - 1];
  const showTyping =
    isLoading &&
    (messages.length === 0 ||
      lastMessage.role === "user" ||
      (lastMessage.isStreaming === true && lastMessage.content === ""));

  // Re-render periodically while a pending confirmation is visible so its
  // buttons become disabled as soon as the server's 10-minute expiry passes.
  useEffect(() => {
    if (!hasPendingConfirmation) return;
    const timer = setInterval(() => setExpiryTick((t) => t + 1), 5000);
    return () => clearInterval(timer);
  }, [hasPendingConfirmation]);

  const badgeKey = messages.map((m) => `${m.id}:${(m.toolsUsed ?? []).join(",")}:${Boolean(m.pendingConfirmation)}`).join("|");

  return (
    <div
      ref={listRef}
      className="flex-1 space-y-5 overflow-y-auto p-5"
      role="log"
      aria-live="polite"
      aria-label="Conversation"
    >
      {isHistoryLoading && messages.length === 0 && (
        <p className="text-muted-foreground">Opening your conversation</p>
      )}
      {!isHistoryLoading && messages.length === 0 && (
        <div className="chat-start">
          <p className="h-tall">What do you want to sort out?</p>
          <p className="mt-2 text-muted-foreground">
            {context.currentTripId
              ? "Atlas can see this trip's plan, budget and packing list."
              : "Open a trip first and Atlas can work with its plan, budget and packing list."}
          </p>
          <ul className="rows mt-5">
            {(context.currentTripId ? TRIP_STARTERS : GENERIC_STARTERS).map((s) => (
              <li key={s}>
                <button
                  type="button"
                  onClick={() => void streamMessage(s)}
                  className="min-h-12 w-full py-3 text-left font-semibold hover:underline"
                >
                  {s}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {messages.map((msg) =>
        msg.isStreaming && msg.content === "" ? null : (
          <div
            key={msg.id}
            className={msg.role === "user" ? "chat-you" : "chat-atlas"}
          >
            <div
                            aria-label={`${msg.role === "user" ? "You" : "Atlas"}: ${msg.content}`}
            >
              <div className="relative">
                <MarkdownContent content={msg.content} streaming={msg.isStreaming} />
              </div>
              {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1" aria-label="Tools used">
                  {msg.toolsUsed.map((tool, i) => (
                    <span key={i} data-atlas-badge>
                      <ToolCallBadge toolName={tool} />
                    </span>
                  ))}
                </div>
              )} {msg.pendingConfirmation && (
                (() => {
                  const p = msg.pendingConfirmation;
                  const busy = Boolean(pendingActionBusy[p.id]);
                  const expired = Boolean(
                    p.expiresAt && new Date(p.expiresAt).getTime() <= Date.now(),
                  );
                  const disabled = busy || expired;
                  return (
                    <div
                      data-atlas-confirm
                      className="mt-4 border-t-4 border-foreground pt-3"
                    >
                      <p className="mb-3 font-semibold">{p.summary}</p>
                      {expired ? (
                        <p className="text-[0.8125rem] text-muted-foreground">
                          This has timed out. Ask Atlas again.
                        </p>
                      ) : (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => void confirmPendingAction(msg.id, p.id)}
                            className="btn btn-main btn-sm"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => void rejectPendingAction(msg.id, p.id)}
                            className="btn btn-sm"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        ),
      )}
      {showTyping && <TypingIndicator />}
      <div ref={bottomRef} aria-hidden="true" />
    </div>
  );
}