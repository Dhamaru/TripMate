export const TIP_GROUPS = ["Getting around", "Food", "Sights", "Shopping", "Money"] as const;
export type TipGroup = (typeof TIP_GROUPS)[number] | "More";

const WORDS: Record<(typeof TIP_GROUPS)[number], RegExp> = {
  "Getting around":
    /\b(metro|subway|bus(es)?|trams?|trains?|taxis?|cabs?|autos?|rickshaws?|tuk-?tuks?|airport|walk(ing)?|bikes?|bicycles?|cycl\w+|scooters?|ferr(y|ies)|transport|uber|ola|grab|rides?|drivers?|driv\w+|parking|routes?|station)\b/gi,
  Food: /\b(eat\w*|food|restaurants?|breakfast|lunch\w*|dinners?|caf[eé]s?|bakery|bakeries|drinks?|water|menus?|bistros?|meals?|snacks?|dish(es)?|coffee|tea|wine|beer|thalis?|picnics?|supermarkets?)\b/gi,
  Sights:
    /\b(museums?|temples?|forts?|beach(es)?|monuments?|palaces?|sunsets?|sunrise|viewpoints?|queues?|church(es)?|cathedral|mosques?|entry|tours?|parks?|gardens?|sights?|sightseeing|attractions?|galler(y|ies)|towers?|landmarks?|views?|tickets?)\b/gi,
  Shopping:
    /\b(shop\w*|souvenirs?|bargain\w*|haggl\w*|malls?|markets?|bazaars?|crafts?|stalls?|boutiques?)\b/gi,
  Money:
    /\b(atms?|cash|cards?|currency|exchange|forex|tipping|gratuity|tax|vat|refund|fees?|budget|money|rupees|euros|coins)\b/gi,
};

/** The group whose words come up most; "More" when none do. */
export function tipGroup(tip: string): TipGroup {
  let best: TipGroup = "More";
  let most = 0;
  for (const group of TIP_GROUPS) {
    const hits = tip.match(WORDS[group])?.length ?? 0;
    if (hits > most) [best, most] = [group, hits];
  }
  return best;
}

const MONEY =
  "(?:(?:₹|€|\\$|£|¥|฿|Rs\\.?|INR|EUR|USD|GBP|AED)\\s?\\d[\\d,.]*\\d|(?:₹|€|\\$|£|¥|฿|Rs\\.?|INR|EUR|USD|GBP|AED)\\s?\\d|\\d[\\d,.]*\\s?(?:€|rupees|euros|dollars|INR|EUR|USD|GBP|AED)(?!\\w))";
const RANGE = `${MONEY}(?:\\s?(?:-|–|to)\\s?(?:${MONEY}|\\d[\\d,]*))?`;
const PRICE = new RegExp(
  `(?:(?:about|around|roughly|from|approx\\.?)\\s)?${RANGE}(?:\\s(?:per|a|an|each|for)\\s?\\w*)?`,
  "i",
);
// "Save ₹500" and "no cards under €10" aren't what something costs.
const NOT_PRICE =
  /\b(?:(?:sav(?:e|es|ing)|cheaper|less|off|discount)\b[^.]{0,20}|(?:under|over|below|above|minimum|least|than)\s)$/i;

export interface Tip {
  text: string;
  action: string;
  why: string;
  more: string;
  price: string;
}

const tidy = (s: string) => {
  const t = s
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s,;:.–—-]+|[\s,;:–—-]+$/g, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const sentences = (s: string) => s.match(/.+?(?:[.!?]+(?=\s+["“A-Z₹€])|$)/gs) ?? [];

/** One AI sentence or three, taken apart into what to do, why, and the price. */
export function readTip(raw: string): Tip {
  const text = raw
    .replace(/\*\*|__/g, "")
    .replace(/^\s*(?:[-•*]|\d+[.)])\s+/, "")
    .trim();
  const found = PRICE.exec(text);
  const price = found && !NOT_PRICE.test(text.slice(0, found.index)) ? found[0].trim() : "";
  // "(about €2)" has nothing left to say once the price has its own line.
  const rest = price
    ? text.replace(/\(([^()]*)\)/g, (all, inside) =>
        inside.includes(price) && inside.length < price.length + 12 ? "" : all,
      )
    : text;

  const [first = "", ...after] = sentences(rest);
  const cut =
    /^(.{8,80}?)(?::\s|\s[–—-]\s|;\s)(.+)$/s.exec(first) ??
    /^(.{12,90}?),?\s((?:because|since|as it|so that|so you|to (?:avoid|save|skip|beat|get|see)|which|where|for (?:a|the|better))\b.+)$/s.exec(
      first,
    );
  const [action, why, more] = cut
    ? [cut[1], cut[2], after]
    : [first, after[0] ?? "", after.slice(1)];
  return {
    text,
    action: tidy(action).replace(/\.$/, ""),
    why: tidy(why),
    more: tidy(more.join(" ")),
    price: price ? tidy(price) : "",
  };
}

/** "Instead of a taxi, take the metro" in two halves. `instead` is "" when it only says what to try. */
export function readSwap(raw: string): { instead: string; try: string } {
  const text = raw.replace(/\*\*|__/g, "").trim();
  const a = /^(?:instead of|rather than)\s+(.+?)(?:,|:|\s[–—-])\s+(?:try|consider)?\s*(.+)$/is.exec(
    text,
  );
  if (a) return { instead: tidy(a[1]), try: tidy(a[2]) };
  const b =
    /^(?:skip|avoid)\s+(.+?)(?:,|;|\sand\s|\s[–—-])\s*(?:and\s)?(?:try|instead,?)?\s*(.+)$/is.exec(
      text,
    );
  if (b) return { instead: tidy(b[1]), try: tidy(b[2]) };
  const c = /^(.+?),?\s+(?:instead of|rather than)\s+([^.;(]+)(.*)$/is.exec(text);
  if (c) return { instead: tidy(c[2]), try: tidy(`${c[1]} ${c[3]}`) };
  return { instead: "", try: tidy(text) };
}
