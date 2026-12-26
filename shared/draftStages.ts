/** What the server is doing for a draft right now. Sent as each step starts, never guessed. */
export type DraftStage = "costs" | "research" | "draft" | "check" | "redraft" | "places" | "backup";
