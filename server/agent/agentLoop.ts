// Atlas Agent — Core Agent Loop (Gemini)

import OpenAI from "openai";
import type {
  AgentContext,
  AgentInput,
  AgentResponse,
  AgentStructuredData,
  Mutation,
  PendingConfirmation,
} from "./types";
import type { Message } from "./types";
import { AtlasMemoryService } from "./memory";
import { prepareHistory } from "./historyContext";
import { buildSystemPrompt } from "./systemPrompt";
import { todayFor } from "../services/tripClock";
import { TRIPMATE_TOOLS } from "./tools/definitions";
import { executeTool, type ExecutorDeps } from "./tools/executor";
import { TripEdits, type Settled } from "./tripEdits";
import { calculateFormalConfidence } from "./confidence";
import {
  isProviderOpen,
  recordSuccess,
  recordFailure,
  hasTokenBudget,
  recordTokenUsage,
  estimateTokens,
} from "./providerHealth";
import { TripModel } from "../../shared/schema";
import { hasCities, placesOf } from "../../shared/places";
import { isQuotaError } from "../services/agents/utils";
import { untilCancelled } from "../services/untilCancelled";
import { config } from "../config";
import logger from "../logger";

const MAX_ITERATIONS = 6;
/** How long one model call may take to start answering. */
const CALL_MS = 20_000;
// The chat gives up after 45 seconds without a sign of life (agentStore.ts). Stopping
// first means it's told, and nothing goes on behind it.
const QUIET_MS = 40_000;
// Atlas runs on Google Gemini via its OpenAI-compatible endpoint (billed
// account, function-calling verified live 2026-09-10). The old free-tier
// chain (OpenRouter / Groq / NVIDIA ×2) was pulled — providers kept
// silently dropping models and exhausting quota, which put every prod
// request into the no-tools fallback. Two Gemini model slots so the
// existing per-index retry/circuit-breaker logic still has somewhere to
// fall; both hit the same key + endpoint.
// Retired free-provider chain (OpenRouter/Groq/NVIDIA) removed 2026-09-11.
// Atlas runs on Gemini only (AI Studio key) via OpenAI-compatible endpoint.
// Two slots keep the existing per-index retry/circuit-breaker logic intact.
const GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
export const MODELS = ["gemini-3.6-flash", "gemini-flash-latest"];
export const MODEL_BASE_URLS = [GEMINI_OPENAI_BASE_URL, GEMINI_OPENAI_BASE_URL];
const MODEL_KEYS = [config.GEMINI_API_KEY, config.GEMINI_API_KEY];

// Computed once — TRIPMATE_TOOLS is static, no need to re-stringify it on
// every single iteration of every request just to estimate its token cost.
const toolsTokenEstimate = estimateTokens(JSON.stringify(TRIPMATE_TOOLS));

/**
 * Classifies whether a provider error is worth falling back to the next
 * model for (quota/rate-limit, timeout/connection, or a stale-resource 410),
 * versus a genuine hard failure that should just surface to the user.
 * Shared by both the initial completion-request error handler and the
 * mid-stream error handler below — a 410 or timeout can happen either before
 * the stream starts or partway through it, and previously only the former
 * was caught, so a mid-stream failure skipped fallback entirely and went
 * straight to a hard user-facing error with working models still available.
 */
function classifyFallbackError(err: any): { shouldFallback: boolean; reason: string } {
  const msg = String(err?.message || "");
  const isQuotaOrRateLimit =
    err?.status === 429 ||
    /resourceexhausted|rate.?limit|quota|too many requests|insufficient balance/i.test(msg);
  const isTimeoutOrConnection =
    err?.name === "APIConnectionTimeoutError" ||
    err?.name === "APIConnectionError" ||
    /timeout|timed out|econnreset|econnrefused|etimedout|aborted|connection error|terminated|premature close/i.test(
      msg,
    );
  const isGone = err?.status === 410;
  // OpenRouter (added as MODELS[0]) surfaces upstream-provider failures in
  // shapes the checks above never anticipated — "Provider returned an
  // empty response", "520 Provider returned error" — neither matches
  // 429/410/timeout, so this used to fall through to shouldFallback:false
  // and kill the whole request on a single transient OpenRouter hiccup
  // instead of trying Groq/NVIDIA, live-confirmed for the empty-response
  // case (currency-conversion golden-eval case failed outright rather
  // than cascading). Any 5xx, or OpenRouter's own "provider returned"
  // phrasing regardless of status code, is exactly the "try the next one"
  // signal — treat it that way.
  const isUpstreamProviderError =
    (typeof err?.status === "number" && err.status >= 500 && err.status < 600) ||
    /provider returned|empty response|bad gateway|service unavailable/i.test(msg);
  // Every model in MODELS uses the same Gemini key, so a quota/credit error
  // on one is guaranteed on the next — falling back only adds a wasted call.
  if (isQuotaOrRateLimit || err?.status === 402)
    return { shouldFallback: false, reason: "Quota/rate-limit" };
  if (isGone) return { shouldFallback: true, reason: "410 Gone" };
  if (isTimeoutOrConnection) return { shouldFallback: true, reason: "Timeout" };
  if (isUpstreamProviderError) return { shouldFallback: true, reason: "Upstream provider error" };
  return { shouldFallback: false, reason: "" };
}

/**
 * Runs the Atlas agent loop using Gemini.
 */
export async function runAgentLoop(
  input: AgentInput & {
    onToken?: (token: string) => void;
    onTool?: (toolName: string) => void;
    /** What this step had shown is taken back: the reply so far is `text`. */
    onReset?: (text: string) => void;
    /** Aborts once nobody is waiting for the answer. */
    signal?: AbortSignal;
  },
  deps: ExecutorDeps,
): Promise<AgentResponse> {
  if (!config.GEMINI_API_KEY) {
    console.warn("[Agent] GEMINI_API_KEY not set. Add it to Render environment variables.");
    throw new Error("AI service not configured. Please contact support.");
  }
  const clientsByModel = MODELS.map(
    (_, i) =>
      new OpenAI({
        apiKey: MODEL_KEYS[i] || config.GEMINI_API_KEY || "",
        baseURL: MODEL_BASE_URLS[i],
        timeout: CALL_MS, // fail fast instead of hanging when the provider stalls under quota exhaustion
        maxRetries: 0, // we handle model fallback ourselves; the SDK's own retries would just multiply the hang
      }),
  );
  const openai = clientsByModel[0];

  const quiet = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The person has just seen something happen. */
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => quiet.abort(new Error("Nothing to show for too long")), QUIET_MS);
    timer.unref?.();
  };
  alive();
  const signal = input.signal ? AbortSignal.any([input.signal, quiet.signal]) : quiet.signal;
  /** Stops waiting for `work` once the time is up or the person has gone. */
  const orStop = <T>(work: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) stop();
      signal.addEventListener("abort", stop, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });

  // The trip itself, not what the browser says about it.
  const trip = input.context.tripId
    ? await TripModel.findById(input.context.tripId)
        .select(
          "destination places days startDate budget currency travelStyle status groupSize collaborators.role",
        )
        .lean()
        .catch(() => null)
    : null;
  const systemPrompt = buildSystemPrompt(
    trip ? { ...input.context, ...tripFacts(trip) } : input.context,
    await todayFor(input.context.userId),
  );

  // Initial message history
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
  ];

  const toApiMessage = (msg: Message) =>
    ({
      // Gemini's OpenAI-compat endpoint uses standard OpenAI roles
      role: msg.role,
      content: msg.content,
      ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}),
      ...(msg.tool_call_id ? { tool_call_id: msg.tool_call_id } : {}),
    }) as OpenAI.Chat.Completions.ChatCompletionMessageParam;

  // Add conversation history
  messages.push(...(input.conversationHistory ?? []).map(toApiMessage));

  // Add current user message
  messages.push({ role: "user", content: input.message });

  const toolsUsed: string[] = [];
  let totalToolCalls = 0;
  let successfulToolCalls = 0;
  let totalTokens = 0;
  let finalText = "";
  let before = ""; // what earlier steps have sent to the chat
  let shown = ""; // what this step has already sent
  const say = (text: string) => {
    if (!shown && before && text.trim()) text = `\n\n${text.trimStart()}`;
    shown += text;
    alive();
    input.onToken?.(text);
  };
  /** Takes back what this step has shown: it starts again, or what follows isn't for reading. */
  const unsay = () => {
    if (shown) input.onReset?.(before);
    shown = "";
  };
  const dropped = (): AgentResponse => {
    clearTimeout(timer);
    return {
      outcome: "dropped",
      message: "",
      toolsUsed,
      confidence: { score: 0, level: "low" },
      tokensUsed: totalTokens,
    };
  };
  let finishReason: string | null | undefined;
  let currentFeasibilityScore: number | undefined = undefined;
  const pendingConfirmations: PendingConfirmation[] = [];
  const waitFor = (toolName: string, d: any) => {
    // Asked twice for the same change: one pair of buttons is enough.
    // The newest, as the older one has stopped working.
    const card = {
      id: d.pendingActionId,
      toolName,
      summary: d.summary,
      expiresAt: d.expiresAt,
    };
    const same = pendingConfirmations.findIndex((p) => p.summary === d.summary);
    if (same < 0) pendingConfirmations.push(card);
    else pendingConfirmations[same] = card;
  };
  const ran = new Set<string>();
  // Trip changes wait here until Atlas has asked for all of them. See tripEdits.ts.
  const edits = new TripEdits(input.context.userId || input.userId, deps);
  const settle = async (cardOnly = false): Promise<Settled> => {
    // Nobody would see the change or its Undo, and they'd ask for it again.
    input.signal?.throwIfAborted();
    const settled = await edits.settle({ otherCards: pendingConfirmations.length, cardOnly });
    pendingConfirmations.push(...settled.cards);
    mutations.push(...settled.mutations);
    if (settled.mutations.length) for (const t of edits.tools) ran.add(t);
    return settled;
  };
  const mutations: Mutation[] = [];
  const groundingSignals = { mentions: 0, verified: 0 };
  let lastIteration = 0;

  let currentModelIndex = 0;
  // A rate-limit/timeout on Gemini is usually transient — one short backoff
  // retry on the SAME model recovers most of them, which matters because
  // both model slots share one API key (and one quota), so advancing the
  // index on a 429 just hits the same limit again and dumps the user into
  // the no-tools fallback. Reset whenever the model index actually moves.
  let sameModelRetries = 0;
  let retryGuardIndex = 0;

  // Fail fast instead of fail slow: if every provider is simultaneously
  // circuit-open (recent failures) or out of tracked token budget, the
  // request is going to fail no matter what — the only question is
  // whether the user waits ~25s to find that out or gets told
  // immediately. Checked once, up front, before spending anything
  // (including the summarization call below) on a doomed request.
  const preflightEstimate = estimateTokens(JSON.stringify(messages)) + toolsTokenEstimate + 1024;
  const allProvidersExhausted = MODELS.every(
    (_, i) => isProviderOpen(i) || !hasTokenBudget(i, preflightEstimate),
  );
  if (allProvidersExhausted) {
    console.warn(
      "[Atlas:Loop] All providers circuit-open or over token budget — failing fast instead of a doomed attempt.",
    );
    return {
      outcome: "busy",
      message:
        "Atlas is handling a lot of requests right now and needs a moment to catch up — please try again in about a minute.",
      toolsUsed: [],
      confidence: { score: 0.1, level: "low" },
      tokensUsed: 0,
    };
  }

  try {
    // Replace the raw history with the stored summary plus recent turns.
    if (input.conversationHistory?.length) {
      const prior = input.conversationKey
        ? await AtlasMemoryService.getSummary(input.conversationKey, input.userId)
        : {};
      const { context, updated } = await prepareHistory(
        input.conversationHistory,
        prior,
        async (previousSummary, turns) => {
          const res = await (deps.openai ?? openai).chat.completions.create(
            {
              model: MODELS[0],
              messages: [
                {
                  role: "system",
                  content:
                    "Summarize this conversation in 3 sentences, preserving key decisions, trip details, and data. Build on the earlier summary if there is one.",
                },
                {
                  role: "user",
                  content: [
                    ...(previousSummary ? [`Earlier summary: ${previousSummary}`] : []),
                    ...turns.map((m) => `${m.role}: ${m.content ?? JSON.stringify(m.tool_calls)}`),
                  ].join("\n"),
                },
              ],
              max_tokens: 2048, // thinking counts too
            },
            { signal, timeout: CALL_MS },
          );
          return res.choices[0].message.content ?? "";
        },
      );
      messages.splice(1, input.conversationHistory.length, ...context.map(toApiMessage));
      if (updated && input.conversationKey) {
        await AtlasMemoryService.saveSummary(input.conversationKey, input.userId, updated);
      }
    }
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      lastIteration = iteration;
      signal.throwIfAborted();

      // Circuit breaker: skip a provider that's failed 3+ requests in a
      // row without spending its 25s timeout on a request it's very
      // likely to fail again — this is what actually caused the ~30s
      // reply latency during an outage where every provider was down.
      //
      // Token-budget admission control: skip a provider that DOESN'T
      // have a hard failure yet but almost certainly will — Groq's
      // real 12k-tokens/minute ceiling (measured via its own
      // x-ratelimit headers) means a request can be predictably over
      // budget before it's even sent. Checking this ourselves turns a
      // guaranteed-slow 429 round-trip into an immediate correct
      // routing decision instead.
      //
      // If every remaining provider is open/over-budget, fall through
      // and try the current one anyway — best effort beats a hard
      // refusal.
      const estimatedRequestTokens =
        estimateTokens(JSON.stringify(messages)) + toolsTokenEstimate + 1024;
      while (
        currentModelIndex < MODELS.length - 1 &&
        (isProviderOpen(currentModelIndex) ||
          !hasTokenBudget(currentModelIndex, estimatedRequestTokens))
      ) {
        const why = isProviderOpen(currentModelIndex)
          ? "circuit open (repeated recent failures)"
          : "insufficient token budget in current window";
        console.warn(`[Atlas:Loop] Skipping ${MODELS[currentModelIndex]} — ${why}`);
        currentModelIndex++;
      }

      let stream;
      let iterationTokens = 0;
      try {
        stream = await (deps.openai ?? clientsByModel[currentModelIndex]).chat.completions.create(
          {
            model: MODELS[currentModelIndex],
            messages: messages,
            tools: TRIPMATE_TOOLS as any,
            // The model's thinking counts too: at 1024 an edit was cut off halfway and
            // the person got no answer. Only what is used is paid for.
            max_tokens: 4096,
            temperature: 0.2,
            top_p: 0.7,
            stream: true,
            stream_options: { include_usage: true },
          },
          { signal, timeout: CALL_MS },
        );
      } catch (apiErr: any) {
        signal.throwIfAborted();
        const { shouldFallback, reason } = classifyFallbackError(apiErr);
        if (shouldFallback) {
          if (retryGuardIndex !== currentModelIndex) {
            retryGuardIndex = currentModelIndex;
            sameModelRetries = 0;
          }
          if (sameModelRetries < 2) {
            sameModelRetries++;
            const backoff = 700 * sameModelRetries + Math.floor(Math.random() * 400);
            console.warn(
              `[Atlas:Loop] ${reason} on ${MODELS[currentModelIndex]} (${apiErr?.message}). Retry ${sameModelRetries}/2 in ${backoff}ms.`,
            );
            await new Promise((r) => setTimeout(r, backoff));
            iteration--;
            continue;
          }
          recordFailure(currentModelIndex, reason);
          if (currentModelIndex < MODELS.length - 1) {
            console.warn(
              `[Atlas:Loop] ${reason} hit for ${MODELS[currentModelIndex]} (${apiErr?.message}). Falling back to ${MODELS[currentModelIndex + 1]}`,
            );
            currentModelIndex++;
            iteration--; // Retry this iteration
            continue;
          }
        }
        throw apiErr;
      }

      let fullContent = "";
      let sent = 0; // how much of it
      before += shown;
      shown = "";
      const toolCalls: any[] = [];

      let streamUsage = 0;
      try {
        for await (const chunk of stream) {
          // Usage can arrive on several chunks (Gemini repeats the running
          // total); summing them inflated the count several times over and
          // tripped the token budget early. Keep the latest value per call.
          if ((chunk as any).usage) {
            streamUsage = (chunk as any).usage.total_tokens ?? streamUsage;
          }
          finishReason = chunk.choices[0]?.finish_reason ?? finishReason;
          const delta = chunk.choices[0]?.delta;
          if (delta?.content) {
            fullContent += delta.content;
            // With a change waiting to be saved, what Atlas says about it is held back
            // until that has worked.
            if (!edits.count && !MAYBE_JSON.test(fullContent)) {
              say(fullContent.slice(sent));
              sent = fullContent.length;
            }
          }

          if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
              // OpenAI streams tool calls fragmented across deltas, each
              // tagged with `index`. Gemini's OpenAI-compat endpoint omits
              // `index` and sends each call whole in a single delta — fall
              // back to appending in that case.
              const idx = tc.index ?? toolCalls.length;
              if (!toolCalls[idx]) {
                toolCalls[idx] = {
                  id: tc.id,
                  type: "function",
                  function: { name: "", arguments: "" },
                };
              }
              if (tc.id) toolCalls[idx].id = tc.id;
              if (tc.function?.name) {
                toolCalls[idx].function.name = tc.function.name;
              }
              if (tc.function?.arguments) {
                toolCalls[idx].function.arguments += tc.function.arguments;
              }
              // Gemini 3.x requires the thought_signature to be echoed back
              // on the assistant turn or the next call 400s — carry it.
              if ((tc as any).extra_content) {
                toolCalls[idx].extra_content = (tc as any).extra_content;
              }
            }
          }
        }
        // The SDK ends an aborted stream as if it had finished.
        signal.throwIfAborted();
      } catch (streamErr: any) {
        signal.throwIfAborted();
        unsay();
        // The completion call above can succeed and start streaming,
        // then the connection itself 410s/times out partway through
        // (observed live, right after a tool-call round-trip) — that
        // previously escaped uncaught here, skipped model fallback
        // entirely, and surfaced a raw provider error to the user
        // even with working models left in the chain. Any partial
        // content/tool-call state from this attempt is discarded;
        // the whole iteration retries fresh against the next model.
        const { shouldFallback, reason } = classifyFallbackError(streamErr);
        if (shouldFallback) {
          if (retryGuardIndex !== currentModelIndex) {
            retryGuardIndex = currentModelIndex;
            sameModelRetries = 0;
          }
          if (sameModelRetries < 2) {
            sameModelRetries++;
            const backoff = 700 * sameModelRetries + Math.floor(Math.random() * 400);
            console.warn(
              `[Atlas:Loop] ${reason} mid-stream on ${MODELS[currentModelIndex]} (${streamErr?.message}). Retry ${sameModelRetries}/2 in ${backoff}ms.`,
            );
            await new Promise((r) => setTimeout(r, backoff));
            iteration--;
            continue;
          }
          recordFailure(currentModelIndex, reason);
          if (currentModelIndex < MODELS.length - 1) {
            console.warn(
              `[Atlas:Loop] ${reason} hit mid-stream for ${MODELS[currentModelIndex]} (${streamErr?.message}). Falling back to ${MODELS[currentModelIndex + 1]}`,
            );
            currentModelIndex++;
            iteration--;
            continue;
          }
        }
        throw streamErr;
      }

      iterationTokens += streamUsage;
      totalTokens += streamUsage;
      recordSuccess(currentModelIndex);
      recordTokenUsage(currentModelIndex, iterationTokens);

      const message = {
        role: "assistant" as const,
        content: fullContent || null,
        tool_calls: toolCalls.length > 0 ? toolCalls.filter(Boolean) : undefined,
      };
      messages.push(message as any);

      if (message.tool_calls && message.tool_calls.length > 0) {
        // Execute tool calls
        const toolExecutionPromises = message.tool_calls.map(async (toolCall) => {
          const toolName = toolCall.function.name;
          if (!toolsUsed.includes(toolName)) {
            toolsUsed.push(toolName);
          }
          totalToolCalls++;
          alive();
          input.onTool?.(toolName);

          const toolResult = await untilCancelled(signal, () =>
            executeTool(toolName, toolCall.function.arguments, input.context, { ...deps, edits }),
          );

          if (toolResult.success) {
            successfulToolCalls++;
            if (!edits.tools.has(toolName)) ran.add(toolName);
            const data = toolResult.data as any;
            if (data?.feasibilityScore !== undefined) {
              currentFeasibilityScore = data.feasibilityScore;
            }
            if (data?.mutations && Array.isArray(data.mutations)) {
              mutations.push(...data.mutations);
            }
            if (toolName === "search_places" || toolName === "get_weather") {
              groundingSignals.verified++;
            }
          } else if ((toolResult.data as any)?.requiresConfirmation) {
            // Surfaced to the client so it can render a real
            // confirm/reject buttons — see server/agent/pendingActions.ts.
            waitFor(toolName, toolResult.data);
          }

          return {
            role: "tool" as const,
            tool_call_id: toolCall.id,
            content: JSON.stringify(toolResult),
          };
        });

        const toolMessages = await orStop(Promise.all(toolExecutionPromises));
        messages.push(...toolMessages);
        continue;
      }

      // No more tool calls, we have the final answer
      finalText = message.content || "";
      break;
    }
  } catch (err: any) {
    if (input.signal?.aborted) return dropped();
    logger.error("ATLAS_MODEL_ERROR", {
      requestId: input.context.requestId,
      model: MODELS[currentModelIndex],
      status: err?.status,
      code: err?.code,
      type: err?.type ?? err?.name,
      error: String(err?.message ?? err).slice(0, 300),
      step: lastIteration + 1,
      tools: toolsUsed,
    });

    // It broke off, so nothing is saved on its word: what it had ready becomes a card.
    await settle(true);

    // Last resort: one plain-text reply without tools. Not after a used-up allowance,
    // which the same key would only hit again, nor once the time is up.
    try {
      if (isQuotaError(err)) throw err;
      signal.throwIfAborted();
      const priorTurns = messages
        .filter(
          (m): m is { role: "user" | "assistant"; content: string } =>
            (m.role === "user" || m.role === "assistant") &&
            typeof m.content === "string" &&
            m.content.length > 0,
        )
        .slice(-8);
      const reply = await untilCancelled(signal, () =>
        deps.aiService.generateFallbackReply(
          input.message,
          systemPrompt +
            "\n\nNote: live trip data/tools are temporarily unavailable — answer from general travel knowledge, using the conversation so far for context, and say so if the question needs live data. Never reply with raw JSON; format any list as plain bullet points.",
          priorTurns,
        ),
      );
      const fallbackText = withoutJson(reply ?? "");
      if (fallbackText) {
        unsay();
        say(fallbackText);
        return {
          outcome: "model_error_plain_reply",
          message: fallbackText,
          toolsUsed,
          confidence: { score: 0.4, level: "low" },
          tokensUsed: totalTokens,
          pendingConfirmations,
        };
      }
    } catch (fallbackErr: any) {
      console.error("[Atlas:Loop] No fallback reply:", fallbackErr.message);
    } finally {
      clearTimeout(timer);
    }

    // The raw provider error ("402 status code (no body)") used to be shown
    // to users; it's logged above, users get a plain message.
    if (input.signal?.aborted) return dropped();
    const sorry = "Atlas is temporarily unavailable. Please try again in a few minutes.";
    unsay();
    say(sorry);
    clearTimeout(timer);
    return {
      outcome: "model_error",
      message: sorry,
      toolsUsed,
      confidence: { score: 0.2, level: "low" },
      tokensUsed: totalTokens,
      pendingConfirmations,
    };
  }

  clearTimeout(timer);
  if (input.signal?.aborted) return dropped();
  // Out of turns before it had finished: ask, rather than save half of a request.
  const structuredData = extractStructuredData(finalText);
  const held = shown !== finalText;
  finalText = withoutJson(finalText);
  const { undo, failed } = await settle(!finalText && lastIteration === MAX_ITERATIONS - 1);
  if (failed) finalText = failed;
  const empty = !finalText;
  if (empty) {
    logger.warn("ATLAS_EMPTY_REPLY", {
      requestId: input.context.requestId,
      model: MODELS[currentModelIndex],
      finishReason,
      tools: toolsUsed,
    });
    finalText =
      totalToolCalls > 0
        ? pendingConfirmations.length > 0
          ? "Have a look at the change below, and press Confirm if it's right."
          : undo
            ? "That's done."
            : "I couldn't finish that answer. Please ask me again."
        : "I didn't get that. Could you ask it another way?";
  }

  if (held) {
    if (finalText.startsWith(shown.trim())) {
      const rest = finalText.slice(shown.trim().length);
      if (rest) say(rest);
    } else {
      unsay();
      say(finalText);
    }
  }

  // FORMAL CONFIDENCE CALCULATION
  const toolSuccessRate = totalToolCalls > 0 ? successfulToolCalls / totalToolCalls : 1;
  const consistency = lastIteration === 0 ? 1.0 : lastIteration < 3 ? 0.7 : 0.4;
  const grounding =
    totalToolCalls === 0 ? 1.0 : Math.min(1, groundingSignals.verified / (totalToolCalls || 1));
  const coverage = finalText.length > 50 ? 1.0 : 0.5; // Heuristic for now

  const formalConfidence = calculateFormalConfidence({
    tools: toolSuccessRate,
    grounding: grounding,
    consistency: consistency,
    coverage: coverage,
  });

  return {
    outcome: empty ? "empty" : "ok",
    message: finalText,
    // The chat labels these "updated" or "saved", which isn't true of a change
    // still waiting for a click.
    toolsUsed: toolsUsed.filter(
      (t) =>
        ran.has(t) || !(edits.tools.has(t) || pendingConfirmations.some((p) => p.toolName === t)),
    ),
    structuredData: Object.keys(structuredData).length > 0 ? structuredData : undefined,
    confidence: formalConfidence,
    feasibilityScore: currentFeasibilityScore,
    mutations: mutations.length > 0 ? mutations : undefined,
    tokensUsed: totalTokens,
    pendingConfirmations,
    undo,
  };
}

/** A reply with a code block, or that turns into data: not shown until it has been checked. */
const MAYBE_JSON = /^\s*[{[]|```|\{\s*(["']|$)|\[\s*([{["]|$)/;
const DATA = /\{\s*(?:"[^"\n]*"|'[^'\n]*')\s*:|\[\s*(?:[{[]|"[^"]*"\s*[,\]]|-?\d[\d.]*\s*,)/g;
/** ["Closed"] and [1, 2] can be part of a sentence. */
const inSentence = (v: unknown) =>
  Array.isArray(v) &&
  !v.some((x) => x && typeof x === "object") &&
  v.filter((x) => typeof x === "string").length < 2;

/** Where the data opening at `from` ends, or -1 if it was cut off. */
function endOfJson(text: string, from: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && !--depth) return i + 1;
  }
  return -1;
}

/** Nobody should be shown data. What is left is "" when the reply was nothing else. */
export function withoutJson(text: string): string {
  let rest = text.replace(/```(?:json)?\s*[{[][\s\S]*?(?:```|$)/g, "");
  let kept = "";
  let from = 0;
  DATA.lastIndex = 0;
  for (let hit; (hit = DATA.exec(rest));) {
    const end = endOfJson(rest, hit.index);
    const part = rest.slice(hit.index, end < 0 ? undefined : end);
    let data = end < 0 ? !/^\[\s*[-\d]/.test(part) : /^\[?\s*\{/.test(part);
    try {
      data = !inSentence(JSON.parse(part));
    } catch {
      // Cut off, or not quite JSON: how it starts decides.
    }
    DATA.lastIndex = data ? (end < 0 ? rest.length : end) : hit.index + 1;
    if (!data) continue;
    kept += rest.slice(from, hit.index);
    from = DATA.lastIndex;
  }
  const cut = rest !== text || from > 0;
  rest = (kept + rest.slice(from)).trim();
  // "Here you go:" on its own introduces nothing.
  if (cut && /^[^\n]*:$/.test(rest)) return "";
  try {
    return typeof JSON.parse(rest) === "object" ? "" : rest;
  } catch {
    return rest;
  }
}

/** What the prompt says about the open trip, so a plain question needs no lookup. */
function tripFacts(trip: any): Partial<AgentContext> {
  return {
    tripDestination: hasCities(trip)
      ? placesOf(trip)
          .map((p) => `${p.name} (${p.days} ${p.days === 1 ? "day" : "days"})`)
          .join(", then ")
      : trip.destination,
    tripDays: trip.days,
    tripStart: trip.startDate ? new Date(trip.startDate).toISOString().slice(0, 10) : undefined,
    tripBudget: trip.budget,
    tripCurrency: trip.currency,
    tripStyle: trip.travelStyle,
    tripStatus: trip.status,
    tripPeople: trip.groupSize,
    tripMembers: 1 + (trip.collaborators?.length ?? 0),
  };
}

/**
 * Extracts structured JSON data from ```json code blocks in the response text.
 */
function extractStructuredData(text: string): AgentStructuredData {
  const result: AgentStructuredData = {};
  if (!text) return result;

  const jsonBlocks = text.match(/```json\s*([\s\S]*?)```/g);
  if (!jsonBlocks) return result;

  for (const block of jsonBlocks) {
    const jsonStr = block
      .replace(/```json\s*/, "")
      .replace(/```$/, "")
      .trim();
    try {
      const parsed = JSON.parse(jsonStr);

      // Detect what type of structured data this is
      if (parsed.categories && typeof parsed.categories === "object") {
        result.packingList = { categories: parsed.categories };
      }
      if (parsed.convertedAmount !== undefined || parsed.rate !== undefined) {
        result.currencyConversion = parsed;
      }
      if (parsed.avgHighTemp !== undefined || parsed.packingFlag !== undefined) {
        result.weatherForecast = parsed;
      }
      if (parsed.accommodation !== undefined && parsed.buffer !== undefined) {
        result.budgetBreakdown = parsed;
      }
      if (parsed.summary && parsed.results && Array.isArray(parsed.results)) {
        result.agentCollaboration = parsed;
      }
    } catch {
      // Ignore malformed JSON blocks
    }
  }

  return result;
}
