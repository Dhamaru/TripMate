import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import Landing from "@/pages/Landing";

const navigate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/", navigate],
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));

const show = async () => {
  render(<Landing />);
  await act(async () => {});
};

beforeEach(() => {
  navigate.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ destinations: [] }), { status: 200 })),
  );
});

describe("Landing", () => {
  it("speaks to everyone first and to groups second", async () => {
    await show();
    expect(screen.getByTestId("hero-description")).toHaveTextContent(
      "On your own, with family or with friends.",
    );
    expect(screen.getByTestId("hero-description")).toHaveTextContent(
      "check money, phrases, weather and emergency numbers before you go",
    );
    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings[0]).toBe("Where to next?");
    expect(headings[1]).toMatch(/vote/i);
  });

  it("claims nothing the app doesn't do", async () => {
    await show();
    expect(document.body.textContent).not.toMatch(
      /offline|without signal|traffic|\d+ (trips|travel)/i,
    );
  });

  it("takes a tapped place to sign up", async () => {
    await show();
    expect(screen.getByTestId("tile-Paris")).toHaveAttribute("href", "/signup?destination=Paris");
    expect(screen.getByTestId("city-Dubai")).toHaveAttribute("href", "/signup?destination=Dubai");
  });

  it("takes the place you name to sign up", async () => {
    await show();
    fireEvent.change(screen.getByTestId("input-destination"), { target: { value: "Goa" } });
    expect(screen.getByTestId("hero-title")).toHaveTextContent("Goa");
    fireEvent.click(screen.getByTestId("button-get-started"));
    expect(navigate).toHaveBeenCalledWith("/signup?destination=Goa");
  });

  it("lightens once, with the headline and button ready from the start", async () => {
    render(<Landing />).unmount();
    await show();
    const photo = () => document.querySelector(".lead-photo")!;
    expect(photo()).toHaveClass("lead-dark");
    expect(screen.getByTestId("hero-title")).toHaveTextContent("Where to next?");
    fireEvent.click(screen.getByTestId("button-get-started"));
    expect(navigate).toHaveBeenCalledWith("/signup");
    fireEvent.load(photo());
    expect(photo()).not.toHaveClass("lead-dark");
    cleanup();
    await show();
    expect(photo()).not.toHaveClass("lead-dark");
  });

  it("never offers places for text that has since changed", async () => {
    vi.useFakeTimers();
    const wait = () => act(() => vi.advanceTimersByTimeAsync(300));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("&q=Goa")
          ? new Response(JSON.stringify([{ name: "Goa", display_name: "Goa, India" }]))
          : new Response("[]", { status: url.includes("/geocode") ? 500 : 200 }),
      ),
    );
    await show();
    const field = screen.getByTestId("input-destination");
    fireEvent.change(field, { target: { value: "Goa" } });
    await wait();
    expect(screen.getByText("India")).toBeInTheDocument();
    fireEvent.change(field, { target: { value: "Goalpara" } });
    expect(screen.queryByText("India")).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue("Goalpara");
    await wait(); // the search fails: still nothing old
    expect(screen.queryByText("India")).toBeNull();
    vi.useRealTimers();
  });

  it("lists a place once, however many ways the map knows it", async () => {
    vi.useFakeTimers();
    const kerala = { state: "Kerala", country: "India" };
    const hit = (display_name: string, address?: object) => ({
      name: display_name.split(",")[0],
      display_name,
      address,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/geocode")
          ? new Response(
              JSON.stringify([
                hit("Kochi, Kerala, 682001, India", { ...kerala, postcode: "682001" }),
                hit("Kochi, Ernakulam, Kerala, India", kerala),
                hit("Kochi, Kochi Prefecture, Japan", { state: "Kochi", country: "Japan" }),
              ]),
            )
          : new Response("[]"),
      ),
    );
    await show();
    fireEvent.change(screen.getByTestId("input-destination"), { target: { value: "Kochi" } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(screen.getAllByText("Kochi", { selector: ".lead-places *" })).toHaveLength(2);
    expect(screen.getByText(/Japan/)).toBeInTheDocument();
    vi.useRealTimers();
  });

  it.each([
    [3, 0],
    [4, 1],
  ])("with %i shared places shows the section %i times", async (n, times) => {
    const destinations = ["Goa", "Paris", "Delhi", "Ooty"].slice(0, n).map((destination) => ({
      destination,
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ destinations }))),
    );
    await show();
    expect(screen.queryAllByText("Where people are going")).toHaveLength(times);
  });

  it("puts one Indian match first, with other countries under it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const at = (name: string, state: string, code: string) => ({
      name,
      display_name: `${name}, ${state}`,
      address: { state, country: code, country_code: code },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/geocode")
          ? new Response(
              JSON.stringify([
                at("Salem", "Oregon", "us"),
                at("Salem", "Massachusetts", "us"),
                at("Salem", "Tamil Nadu", "in"),
                at("Salem", "Kerala", "in"),
              ]),
            )
          : new Response("[]"),
      ),
    );
    await show();
    fireEvent.change(screen.getByTestId("input-destination"), { target: { value: "Salem" } });
    await act(() => vi.advanceTimersByTimeAsync(300));
    const list = document.querySelector(".lead-places")!.textContent!;
    const order = ["Tamil Nadu", "Oregon", "Massachusetts", "Kerala"].map((s) => list.indexOf(s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(-1);
    vi.useRealTimers();
  });

  it("tells a quick tap to keep holding", async () => {
    await show();
    const hold = screen.getByTestId("button-hold");
    // jsdom has no PointerEvent, so its pointerDown loses the button.
    fireEvent(hold, new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(hold).toHaveTextContent("Keep holding");
    fireEvent.pointerUp(hold);
    expect(screen.getByRole("status")).toHaveTextContent("Keep holding until the bar is full.");
    expect(screen.queryByTestId("demo-vote-in")).toBeNull();
  });

  it("counts a demo vote, and can skip the hold", async () => {
    await show();
    fireEvent.click(screen.getByTestId("button-skip-story"));
    fireEvent.click(screen.getByTestId("demo-vote-in"));
    expect(screen.getByTestId("demo-count")).toHaveTextContent("3 in");
    // People are initials here too, never bars.
    expect(screen.getByTestId("demo-count").parentElement).toHaveTextContent(/^KMY/);
  });
});
