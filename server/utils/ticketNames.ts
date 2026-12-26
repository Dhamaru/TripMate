/** Advice about buying a named or special ticket: "Get a Navigo pass", "buy t+ tickets". */
const PRODUCT = [
  /\bt\+/i,
  /\bcarnets?\b/i,
  /\b(day|city|museum|tourist|visitor|metro|subway|bus|tram|train|rail|transit|transport|travel|smart|week(ly|end)?|month(ly)?|heritage|combo|\d+[- ]?(day|hour)s?)[- ](pass(es)?|cards?|tickets?)\b/i,
  /\b(eurail|interrail|oyster|suica|pasmo|navigo|octopus card|ez-?link|nol card|rabbit card|go card)\b/i,
  // A name in capitals: "the Paris Museum Pass". Mountain passes are places.
  /\b(buy|get|purchase|use|grab|with|load|tap)\b[^.!?]{0,40}\b[A-Z][\w+-]*( [A-Z][\w+-]*)* (Pass|Card|Ticket)\b/,
];
const OTHER_CARDS =
  /\b(credit|debit|forex|bank|sim|post|business|id|identity|boarding|student) ?-?(pass|card)s?\b/gi;

/** Whether a tip names a ticket or pass. We can't check any of them are still sold. */
export const namesTicket = (text: string) => {
  const rest = text.replace(OTHER_CARDS, "");
  return PRODUCT.some((p) => p.test(rest));
};

const checkable = (tips?: string[]) => (tips ?? []).filter((t) => !namesTicket(String(t)));
/** AI tips without the ones that name a ticket or pass. */
export const checkableTips = (tips?: { hacks?: string[]; economicalAlternatives?: string[] }) => ({
  hacks: checkable(tips?.hacks),
  economicalAlternatives: checkable(tips?.economicalAlternatives),
});

/** The same text without the sentences that name one. */
export const withoutTicketNames = (text: string) =>
  text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !namesTicket(sentence))
    .join(" ");

/** For prompts: the filter above is the backstop. */
export const NO_TICKET_NAMES =
  "Never name a ticket type, travel card, city card or pass, or tell people to buy one: they change and stop being sold, and you cannot check. Say how to get around or get in, and that the operator's own site has current tickets and prices.";
