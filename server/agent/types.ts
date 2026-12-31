// Atlas Agent — Core Type Definitions

export type AppRoute =
  | "/"
  | "/auth"
  | "/plan-trip"
  | `/trip/${string}`
  | `/trip/${string}/maps`
  | `/trip/${string}/currency`
  | `/trip/${string}/translate`
  | `/trip/${string}/emergency`
  | `/trip/${string}/packing`
  | `/trip/${string}/journal`;

export interface AgentContext {
  userId: string;
  userName?: string;
  tripId?: string;
  tripDestination?: string;
  tripDays?: number;
  tripBudget?: number;
  tripCurrency?: string;
  tripStyle?: string;
  tripStatus?: string;
  /** First day, as YYYY-MM-DD. */
  tripStart?: string;
  tripPeople?: number | string;
  /** Who can open the trip here, its owner included. */
  tripMembers?: number;
  currentPage?: AppRoute | string;
  preferences?: Record<string, unknown>;
  /** Ties what Atlas logs to the request that asked. */
  requestId?: string;
}

export interface AgentInput {
  message: string;
  userId: string;
  context: AgentContext;
  conversationHistory?: Message[];
  // Where this conversation is stored, so its summary can be reused next turn.
  conversationKey?: string;
  onToolCall?: (toolName: string) => void;
}

export interface Message {
  role: "user" | "assistant" | "tool" | "system";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
  // Present when read back via AtlasMemoryService.getHistory (the DB
  // stores it — see memory.ts's addMessages — but every other producer
  // of a Message in this codebase, e.g. agentLoop.ts building a fresh
  // turn, has no timestamp yet); optional rather than widening every
  // call site that constructs one without it.
  timestamp?: string;
  // Persisted per assistant turn so tool provenance survives a history
  // restore (the chat UI no longer loses badges after close/reopen).
  toolsUsed?: string[];
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
  durationMs?: number;
}

export interface SuggestedAction {
  label: string;
  action: string;
  payload?: Record<string, unknown>;
}

export interface AgentStructuredData {
  budgetBreakdown?: {
    accommodation: number;
    food: number;
    transport: number;
    activities: number;
    buffer: number;
    total: number;
  };
  packingList?: {
    categories: Record<string, string[]>;
  };
  weatherForecast?: {
    avgHighTemp: number;
    avgLowTemp: number;
    precipitationChance: number;
    conditionsSummary: string;
    packingFlag: string;
  };
  currencyConversion?: {
    amount: number;
    from: string;
    to: string;
    convertedAmount: number;
    rate: number;
  };
  agentCollaboration?: {
    summary: string;
    results: Array<{
      agent: string;
      success: boolean;
      data: any;
      confidence: number;
    }>;
  };
}

export interface Mutation {
  type: "itinerary_updated" | "budget_updated" | "packing_list_updated" | "profile_updated";
  tripId?: string;
  dayIndex?: number;
  payload?: Record<string, any>;
}

export interface PendingConfirmation {
  id: string;
  toolName: string;
  summary: string;
  /** What it does, one line each, when there is more than one change. */
  lines?: string[];
  expiresAt?: Date;
}

export interface AgentResponse {
  /** How it went, for the log: anything but "ok" has its reason logged too. */
  outcome?: "ok" | "dropped" | "empty" | "busy" | "model_error" | "model_error_plain_reply";
  message: string;
  toolsUsed: string[];
  structuredData?: AgentStructuredData;
  suggestedActions?: SuggestedAction[];
  confidence: {
    score: number;
    level: "high" | "medium" | "low";
    signals?: {
      tools: number;
      grounding: number;
      consistency: number;
      coverage: number;
    };
  };
  feasibilityScore?: number;
  mutations?: Mutation[];
  tokensUsed?: number;
  /** One per change waiting for the person: a single question can ask for several. */
  pendingConfirmations?: PendingConfirmation[];
  /** The change that was just saved, and the id that takes it back. */
  undo?: PendingConfirmation;
}
