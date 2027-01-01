import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { ChatMessageList } from "@/components/agent/ChatMessageList";
import { useAgentStore } from "@/store/agentStore";

let source: any;
beforeEach(() => {
  vi.stubGlobal(
    "EventSource",
    class {
      onmessage?: (e: { data: string }) => void;
      onerror?: () => void;
      close = vi.fn();
      constructor() {
        source = this;
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const last = () => useAgentStore.getState().messages.at(-1)!;

it.each([
  ["the line drops", () => source.onerror(), true, /isn't answering right now/],
  ["you're offline", () => source.onerror(), false, /You're offline/],
  [
    "the server gives up",
    () => source.onmessage({ data: '{"type":"error","error":"Internal stream error"}' }),
    true,
    /isn't answering right now/,
  ],
])("says so in plain words when %s, and lets you ask again", async (_w, fail, online, text) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  const asked = useAgentStore.getState().streamMessage("Where should I eat?");
  await vi.waitFor(() => expect(source).toBeTruthy());
  fail();
  await asked;
  expect(last().content).toMatch(text);
  expect(last().content).not.toMatch(/Error|stream/);
  expect(useAgentStore.getState().isLoading).toBe(false);
});

it("says what Atlas is doing, and takes back an answer that starts again", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  useAgentStore.setState({ messages: [] });
  render(createElement(ChatMessageList));
  let asked: Promise<void>;
  act(() => void (asked = useAgentStore.getState().streamMessage("When is dinner?")));
  const hear = (event: object) =>
    act(() => source.onmessage({ data: JSON.stringify(event) }) as void);
  expect(screen.getByTestId("atlas-doing")).toHaveTextContent("Atlas is thinking");
  hear({ type: "tool", tool: "get_trip_details" });
  expect(screen.getByTestId("atlas-doing")).toHaveTextContent("Atlas is reading your trip");
  hear({ type: "token", content: "Dinner is at" });
  expect(screen.queryByTestId("atlas-doing")).toBeNull();
  hear({ type: "reset", content: "" });
  hear({ type: "token", content: "Dinner is at 8." });
  hear({ type: "done", toolsUsed: [] });
  await asked!;
  expect(last().content).toBe("Dinner is at 8.");
});
