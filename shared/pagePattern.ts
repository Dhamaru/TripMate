/** The kind of page, never which one: "/join/abc123" becomes "/join/:id". */
export function pagePattern(path: string): string {
  return String(path || "/")
    .split(/[?#]/)[0]
    .split("/")
    .slice(0, 8)
    .map((part, i, all) =>
      !part ||
      (/^(?:[a-z][a-z-]{0,23}|v1)$/.test(part) &&
        !/^(join|share|trips|journal|invite|public)$/.test(all[i - 1] ?? ""))
        ? part
        : ":id",
    )
    .join("/");
}
