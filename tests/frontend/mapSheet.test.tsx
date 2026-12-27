import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmRemove } from "@/components/maps/ConfirmRemove";
import { clearOfSheet, openSheet } from "@/lib/mapSheet";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});
const words = (t: string) => Object.assign(document.createElement("p"), { textContent: t });
const box = (top: number, bottom: number) => () =>
  ({ top, bottom, left: 0, right: 390, width: 390, height: bottom - top }) as DOMRect;

it("shows one place at a time, and closes with the button or Escape", () => {
  const first = vi.fn();
  const second = vi.fn();
  openSheet(words("Fontainhas"), first);
  openSheet(words("Fort Aguada"), second);
  expect(first).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("dialog", { name: "Place details" }).textContent).toContain("Fort");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(second).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  openSheet(words("Old Goa"), first);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("moves a pin out from behind the panel, and leaves one in view alone", () => {
  const map = document.createElement("div");
  map.getBoundingClientRect = box(100, 700);
  expect(clearOfSheet(map, { x: 200, y: 300 })).toBeNull(); // no panel
  openSheet(words("Fontainhas"), () => {});
  screen.getByRole("dialog").getBoundingClientRect = box(530, 844);
  expect(clearOfSheet(map, { x: 200, y: 300 })).toBeNull();
  const by = clearOfSheet(map, { x: 200, y: 500 })!;
  const tip = 100 + 500 - by.y;
  expect(tip).toBeLessThan(530);
  expect(tip).toBeGreaterThan(212);
});

it("removes only after a yes", () => {
  const keep = vi.fn();
  const remove = vi.fn();
  render(<ConfirmRemove name="Fontainhas" from="the plan" onKeep={keep} onRemove={remove} />);
  expect(screen.getByRole("alertdialog", { name: "Remove Fontainhas?" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
  expect(remove).not.toHaveBeenCalled();
  expect(keep).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(remove).toHaveBeenCalledTimes(1);
});
