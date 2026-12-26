/** One place, with or without its postcode. A postcode someone searched for comes first, and stays. */
export function placeKey(name?: string) {
  const [first, ...rest] = String(name || "").split(",");
  const area = rest.map((s) => s.replace(/(^|\s)(\d{5,6}|\d{3} \d{3})\s*$/, "").trim());
  return [first.trim(), ...area.filter(Boolean)].join(", ").toLowerCase().replace(/\s+/g, " ");
}
