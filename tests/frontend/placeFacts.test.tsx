import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PlaceFacts } from "@/components/trip/PlaceFacts";
import { localLanguage } from "@shared/localPhrases";

afterEach(cleanup);

describe("place facts", () => {
  it("goes by state in India and by country elsewhere, and doesn't guess", () => {
    expect(localLanguage("IN", "Goa")?.name).toBe("Konkani");
    expect(localLanguage("IN", "Tamil Nadu")?.phrases.map((p) => p.say)).toEqual([
      "vanakkam",
      "nandri",
    ]);
    expect(localLanguage("JP")?.phrases).toHaveLength(2);
    expect(localLanguage("IN", "Nagaland")).toBeNull();
    expect(localLanguage("")).toBeNull();
  });

  it("leaves out what we don't know, and everything when we know nothing", () => {
    const none = { looking: false, country: "", money: "", weather: "", language: null, sos: "" };
    const { container, rerender } = render(<PlaceFacts facts={none} />);
    expect(container.innerHTML).toBe("");
    rerender(<PlaceFacts facts={{ ...none, sos: "112", language: localLanguage("IN", "Goa") }} />);
    expect(screen.getByRole("link", { name: "112" }).getAttribute("href")).toBe("tel:112");
    expect(screen.getByText(/dev borem korum/)).toBeTruthy();
    expect(screen.queryByText("Weather")).toBeNull();
  });

  it("shows the budget instead of a currency you already use", () => {
    const facts = { looking: false, country: "India", weather: "", language: null, sos: "112" };
    const { rerender } = render(
      <PlaceFacts
        facts={{ ...facts, money: "INR, same as you", sameMoney: true }}
        budget="₹7,000 left"
      />,
    );
    expect(screen.queryByText(/same as you/)).toBeNull();
    expect(screen.getByTestId("fact-budget").textContent).toBe("₹7,000 left");
    rerender(
      <PlaceFacts facts={{ ...facts, money: "1 EUR is 99 INR", sameMoney: false }} budget="₹9" />,
    );
    expect(screen.getByText("1 EUR is 99 INR")).toBeTruthy();
  });
});
