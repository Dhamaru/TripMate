import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "@/pages/Landing";

vi.mock("wouter", () => ({
  useLocation: () => ["/", vi.fn()],
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));

const photos = () =>
  [...document.querySelectorAll<HTMLElement>(".lead-photo")].map((i) => i.dataset.place);
const on = () => document.querySelector<HTMLElement>(".lead-photo[data-on]")!.dataset.place;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const load = (place: string) =>
  fireEvent.load(document.querySelector(`.lead-photo[data-place="${place}"]`)!);
let hidden = false;

beforeEach(async () => {
  hidden = false;
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ destinations: [] })),
  );
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const show = async () => {
  render(<Landing />);
  await act(async () => {});
};

describe("landing slideshow", () => {
  it("loads one photo with the page, the next just before its turn", async () => {
    await show();
    load("Jaipur");
    await wait(2900);
    expect(photos()).toEqual(["Jaipur"]);
    await wait(200);
    expect(photos()).toEqual(["Goa", "Jaipur"]);
    expect(on()).toBe("Jaipur");
    load("Goa");
    await wait(1800);
    expect(on()).toBe("Jaipur");
    await wait(200);
    expect(on()).toBe("Goa");
    // The old one goes once the fade is over.
    await wait(1100);
    expect(photos()).toEqual(["Goa"]);
    expect(screen.getByTestId("hero-title")).toHaveTextContent("Where to next?");
  });

  it("waits for a slow photo and skips a broken one", async () => {
    await show();
    await wait(9000);
    expect(on()).toBe("Jaipur");
    fireEvent.error(document.querySelector('[data-place="Goa"].lead-photo')!);
    await wait(3100);
    load("Paris");
    await wait(2000);
    expect(on()).toBe("Paris");
  });

  it("stops for the pause button, a hidden tab and someone typing", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Pause the photos" }));
    await wait(20000);
    expect(photos()).toEqual(["Jaipur"]);
    fireEvent.click(screen.getByRole("button", { name: "Play the photos" }));
    hidden = true;
    fireEvent(document, new Event("visibilitychange"));
    await wait(20000);
    expect(photos()).toEqual(["Jaipur"]);
    hidden = false;
    fireEvent(document, new Event("visibilitychange"));
    fireEvent.focus(screen.getByTestId("input-destination"));
    await wait(20000);
    expect(photos()).toEqual(["Jaipur"]);
    fireEvent.blur(screen.getByTestId("input-destination"));
    await wait(3100);
    expect(photos()).toEqual(["Goa", "Jaipur"]);
  });

  it("jumps to a tapped dot, with its name and credit", async () => {
    await show();
    fireEvent.click(screen.getByTestId("lead-dot-Tokyo"));
    await wait(10);
    load("Tokyo");
    await wait(10);
    expect(on()).toBe("Tokyo");
    expect(screen.getByTestId("lead-dot-Tokyo")).toHaveAttribute("aria-current", "true");
    const caption = document.querySelector("[data-testid=lead-caption][data-on]");
    expect(caption).toHaveTextContent("Tokyo");
    expect(caption).toHaveTextContent("Photo: David Kernan");
  });

  it("brings up the photo of a place being typed, when it's ours", async () => {
    await show();
    fireEvent.change(screen.getByTestId("input-destination"), { target: { value: "delhi" } });
    await wait(10);
    load("Delhi");
    await wait(10);
    expect(on()).toBe("Delhi");
  });

  it("keeps one still photo with reduced motion", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
      addEventListener() {},
      removeEventListener() {},
    }));
    await show();
    await wait(30000);
    expect(photos()).toEqual(["Jaipur"]);
    expect(screen.queryByTestId("lead-pause")).toBeNull();
    expect(document.querySelector(".lead-zoom")).toBeNull();
  });
});
