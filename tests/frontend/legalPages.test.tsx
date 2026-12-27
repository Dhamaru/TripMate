import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import PrivacyPolicy from "@/pages/support/PrivacyPolicy";
import TermsOfService from "@/pages/support/TermsOfService";

it.each([
  ["terms", TermsOfService, 13],
  ["privacy", PrivacyPolicy, 10],
])("shows the owner's %s as text, not Markdown", (_name, Page, clauses) => {
  const { container } = render(<Page />);
  expect(container.querySelectorAll(".legal section")).toHaveLength(clauses);
  expect(container.textContent).toContain("Last updated December 2026");
  expect(container.textContent).toContain(
    "TripMate is run by K Sai Dhamarunath and B Kumar Sai Naidu as individuals. Grievance officer: K Sai Dhamarunath, kasivasi2005@gmail.com. Email your complaint and we'll acknowledge it within 24 hours.",
  );
  expect(container.textContent).not.toContain("[CITY]");
  expect(container.textContent).not.toMatch(/\*\*|\]\(|^#/m);
  // The installed app has no Back button to return from an outside page.
  const outside = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')];
  expect(outside.length).toBeGreaterThan(0);
  expect(outside.every((a) => a.target === "_blank")).toBe(true);
});
