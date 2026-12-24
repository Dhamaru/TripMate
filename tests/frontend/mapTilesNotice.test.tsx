import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useMapTilesNotice } from "@/components/MapTilesNotice";

function fakeLayer() {
  const on: Record<string, () => void> = {};
  return {
    on: (name: string, fn: () => void) => void (on[name] = fn),
    fire: (name: string) => act(() => on[name]()),
    redraw: vi.fn(),
  };
}

describe("Map picture failures", () => {
  it("says so when nothing loads, and tries again", () => {
    const layer = fakeLayer();
    let watch!: (l: any) => void;
    const Map = () => {
      const { watchTiles, notice } = useMapTilesNotice();
      watch = watchTiles;
      return <>{notice}</>;
    };
    render(<Map />);
    act(() => watch(layer));
    layer.fire("tileerror");
    expect(screen.getByRole("status")).toHaveTextContent("The map didn't load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(layer.redraw).toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
    // One missing picture on a working map is not worth a message.
    layer.fire("tileload");
    layer.fire("tileerror");
    expect(screen.queryByRole("status")).toBeNull();
  });
});
