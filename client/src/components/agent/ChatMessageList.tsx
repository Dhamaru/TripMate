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
      className="flex-1 overflow-y-auto p-4 space-y-3 scroll-smooth"
      role="log"
      aria-live="polite"
      aria-label="Conversation"
    >
      {isHistoryLoading && messages.length === 0 && (
        <div className="flex flex-col items-center justify-center h-full gap-2 text-center px-6">
          <div className="w-5 h-5 border-2 border-[var(--explorer-blue)] border-t-transparent rounded-full animate-spin" />
        </div>
      )} {!isHistoryLoading && messages.length === 0 && (
        <div className="flex flex-col items-center justify-center h-full gap-2 text-center px-6">
          <span
            className="w-12 h-12 rounded-full bg-[rgb(var(--explorer-blue-rgb)/10%)] flex items-center justify-center text-2xl mb-1"
            aria-hidden="true"
          >
            🌍
          </span>
          <p className="text-foreground text-sm font-medium">Ask Atlas anything about your trip</p>
          <p className="text-muted-foreground text-xs max-w-[240px]">
            Weather, budgets, packing, places to go — or just tell it what you're planning.
          </p>
          {!context.currentTripId && (
            <p className="text-muted-foreground/70 text-[11px] max-w-[260px] mt-1">
              Tip: Atlas gives its best answers once you've got a trip going — create one first so
              weather, budgets, and packing lists have somewhere to attach.
            </p>
          )}
          <div className="flex flex-col gap-1.5 w-full max-w-[280px] mt-3">
            {(context.currentTripId ? TRIP_STARTERS : GENERIC_STARTERS).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void streamMessage(s)}
                className="text-left text-xs px-3 py-2 rounded-lg border border-border bg-card hover:border-[var(--explorer-blue)] hover:text-[var(--ink-blue-text)] text-muted-foreground transition-colors"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      {messages.map((msg) =>
        msg.isStreaming && msg.content === "" ? null : (
          <div
            key={msg.id}
            className={`flex gap-2 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "assistant" && (
              <div className="w-7 h-7 rounded-full bg-[var(--explorer-blue)] flex items-center justify-center flex-shrink-0 mt-0.5 text-[11px] font-bold text-white">
                A
              </div>
            )}
            <div
              className={
                msg.role === "user"
                  ? "max-w-[78%] px-4 py-2.5 rounded-2xl rounded-br-sm bg-[var(--explorer-blue)] text-white text-sm leading-relaxed shadow-sm"
                  : "max-w-[78%] px-4 py-3 rounded-2xl rounded-bl-sm bg-muted/80 border border-border/50 text-foreground text-sm leading-relaxed"
              }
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
              )} {!msg.toolsUsed && (
                <div className="mt-2 flex flex-wrap gap-1" aria-label="Tools used">
                  <span className="text-muted-foreground text-xs">No tools used</span>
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
                      className="mt-3 p-3 rounded-xl bg-[rgb(var(--explorer-blue-rgb)/10%)] border border-[rgb(var(--explorer-blue-rgb)/30%)]"
                    >
                      <p className="text-xs font-medium text-foreground mb-2">{p.summary}</p>
                      {expired ? (
                        <p className="text-[11px] text-muted-foreground">
                          This confirmation has expired.
                        </p>
                      ) : (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => void confirmPendingAction(msg.id, p.id)}
                            className="px-3 py-1.5 rounded-full text-xs font-semibold bg-[var(--explorer-blue)] text-white hover:bg-[var(--explorer-blue-deep)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => void rejectPendingAction(msg.id, p.id)}
                            className="px-3 py-1.5 rounded-full text-xs font-semibold border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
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