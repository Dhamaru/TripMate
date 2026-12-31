// Task 7 — Chat message list with auto-scroll
import { Empty, Still } from "@/components/page/PageParts";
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
    undoChange,
    pendingActionBusy,
    context,
    streamMessage,
  } = useAgentStore();
  const bottomRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const animatedElsRef = useRef<WeakSet<Element>>(new WeakSet());
  const [, setExpiryTick] = useState(0);
  const hasPendingConfirmation = messages.some((m) => m.pendingConfirmations?.length);

  useEffect(() => {
    if (messages.length) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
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

  const badgeKey = messages
    .map((m) => `${m.id}:${(m.toolsUsed ?? []).join(",")}:${m.pendingConfirmations?.length ?? 0}`)
    .join("|");

  return (
    <div
      ref={listRef}
      className="flex-1 space-y-5 overflow-y-auto p-5"
      role="log"
      aria-live="polite"
      aria-label="Conversation"
    >
      {isHistoryLoading && messages.length === 0 && (
        <Still small label="Opening your conversation" />
      )}
      {!isHistoryLoading && messages.length === 0 && (
        <div className="chat-start">
          <Empty trail title="What do you want to sort out?">
            {context.currentTripId
              ? "No messages yet. Atlas can see this trip's plan, budget and packing list."
              : "No messages yet. Open a trip first and Atlas can work with its plan, budget and packing list."}
          </Empty>
          <ul className="rows">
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
          <div key={msg.id} className={msg.role === "user" ? "chat-you" : "chat-atlas"}>
            <div aria-label={`${msg.role === "user" ? "You" : "Atlas"}: ${msg.content}`}>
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
              )}
              {msg.pendingConfirmations?.map((p) => {
                // One at a time: two edits saved together would clash, and the second be lost.
                const busy = msg.pendingConfirmations!.some((q) => pendingActionBusy[q.id]);
                const expired = Boolean(
                  p.expiresAt && new Date(p.expiresAt).getTime() <= Date.now(),
                );
                const disabled = busy || expired;
                return (
                  <div
                    key={p.id}
                    data-atlas-confirm
                    className="mt-4 border-t-4 border-foreground pt-3"
                  >
                    <p className="mb-3 font-semibold">{p.summary}</p>
                    {p.lines && (
                      <ul className="mb-4 list-disc space-y-1 pl-5">
                        {p.lines.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    )}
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
              })}
              {msg.undo && !(Date.parse(msg.undo.expiresAt ?? "") <= Date.now()) && (
                <div
                  data-testid="atlas-undo"
                  className="mt-4 flex items-center justify-between gap-3 border-t-4 border-foreground pt-3"
                >
                  <p className="min-w-0">{msg.undo.summary}</p>
                  <button
                    type="button"
                    disabled={pendingActionBusy[msg.undo.id]}
                    onClick={() => void undoChange(msg.id, msg.undo!.id)}
                    className="btn btn-sm"
                    data-testid="button-atlas-undo"
                  >
                    Undo
                  </button>
                </div>
              )}
            </div>
          </div>
        ),
      )}
      {showTyping && (
        <TypingIndicator
          tool={lastMessage?.isStreaming ? lastMessage.toolsUsed?.at(-1) : undefined}
        />
      )}
      <div ref={bottomRef} aria-hidden="true" />
    </div>
  );
}
