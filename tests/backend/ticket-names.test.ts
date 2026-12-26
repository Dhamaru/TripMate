/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { checkableTips, namesTicket, withoutTicketNames } from "../../server/utils/ticketNames";

describe("tickets and passes we can't verify", () => {
  it.each([
    "Buy a carnet of t+ tickets for the metro",
    "Get the Paris Museum Pass to skip queues",
    "A 3-day pass pays for itself",
    "Load a Navigo Easy card at any station",
    "Use a Suica on every train",
    "Buy a day ticket or a metro card",
  ])("catches %s", (tip) => expect(namesTicket(tip)).toBe(true));

  it.each([
    "Book your Louvre ticket online",
    "Drive over the Rohtang Pass before noon",
    "Get a permit for Rohtang Pass a day ahead",
    "Use a credit card with no foreign fee",
    "Buy a local SIM card at the airport",
    "Keep your boarding pass",
    "Take the metro, it's faster than a cab",
  ])("leaves %s", (tip) => expect(namesTicket(tip)).toBe(false));

  it("drops only the sentence that names one", () => {
    expect(
      withoutTicketNames(
        "The metro runs until 1.15 am. Buy t+ tickets at any station. Walk after that.",
      ),
    ).toBe("The metro runs until 1.15 am. Walk after that.");
    expect(withoutTicketNames("No full stop here")).toBe("No full stop here");
    expect(withoutTicketNames("")).toBe("");
  });

  it("survives an empty answer", () => {
    expect(checkableTips(undefined)).toEqual({ hacks: [], economicalAlternatives: [] });
  });
});
