import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { Opening } from "@/components/page/Opening";

const open = (path: string) => {
  const { hook, navigate } = memoryLocation({ path });
  render(
    <Router hook={hook}>
      <Opening />
    </Router>,
  );
  return (to: string) => act(() => navigate(to));
};
const shown = () => screen.queryByTestId("opening") !== null;

describe("the logo's opening", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("plays on landing once, and ends by itself inside 1.5 seconds", () => {
    const go = open("/");
    expect(shown()).toBe(true);
    act(() => void vi.advanceTimersByTime(1499));
    expect(shown()).toBe(false);
    go("/help");
    go("/");
    expect(shown()).toBe(false);
  });

  it("plays after signing in, once, and not for someone who was signed in already", () => {
    const go = open("/app/home");
    expect(shown()).toBe(false);
    go("/signin");
    go("/app/home");
    expect(shown()).toBe(true);
    fireEvent.click(screen.getByTestId("opening"));
    expect(shown()).toBe(false);
    go("/signin");
    go("/app/home");
    expect(shown()).toBe(false);
  });

  it("ends on any key", () => {
    open("/");
    fireEvent.keyDown(window, { key: "Tab" });
    expect(shown()).toBe(false);
  });

  it("never plays with reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    open("/");
    expect(shown()).toBe(false);
  });
});
