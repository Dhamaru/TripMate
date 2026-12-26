// Shared currency-code -> display-symbol map. Previously duplicated inline
// in TripDetail.tsx; extracted here so every place that needs to show a
// trip's currency (budget summaries, activity forms, expense forms) uses
// the same mapping instead of drifting or hardcoding "$".
const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  AUD: "A$",
  CAD: "C$",
  JPY: "¥",
  CNY: "¥",
  SGD: "S$",
  THB: "฿",
};

export function getCurrencySymbol(currency?: string): string {
  if (!currency) return CURRENCY_SYMBOLS.INR;
  return CURRENCY_SYMBOLS[currency] || currency;
}

/** "₹1,200", "€12.50" or "AED 40". Small amounts keep their cents. */
export function formatMoney(amount: number, currency = "INR"): string {
  // To the cent first: a converted 63.9999 is "€64", not "€64.00".
  const n = Math.round(Math.abs(amount) * 100) / 100;
  const symbol = getCurrencySymbol(currency);
  const text = n.toLocaleString(currency === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: n < 100 && !Number.isInteger(n) ? 2 : 0,
    maximumFractionDigits: n < 100 ? 2 : 0,
  });
  return `${symbol}${/[A-Z]$/.test(symbol) ? " " : ""}${text}`;
}

/** "€1 is ₹99.35". A rupiah is a fraction of a rupee, so it quotes enough of them to read. */
export function rateText(rate: number, from: string, to: string): string {
  const unit = 10 ** Math.max(0, Math.ceil(-Math.log10(rate)));
  return `${formatMoney(unit, from)} is ${formatMoney(unit * rate, to)}`;
}
