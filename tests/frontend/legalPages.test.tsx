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
  expect(container.textContent).not.toMatch(/\*\*|\]\(|^#/m);
});
