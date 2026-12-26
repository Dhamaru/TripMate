import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null, isAuthenticated: false }) }));
import { ScrollHero } from "@/components/room/ScrollHero";

afterEach(cleanup);
const backing = (props: object) => {
  render(<ScrollHero title="Tirthan Valley" destination="Tirthan Valley" {...(props as any)} />);
  return document.querySelector(".hero-back");
};

// The words on a trip page are cream. In light mode the page is cream too, so a
// trip with no photo showed no name at all.
it("keeps something dark behind the name when a trip has no photo", () => {
  expect(backing({ reveal: true })).not.toBeNull();
  expect(document.querySelector(".hero-back img")).toBeNull();
});
it("leaves a poster alone: it has its own colour", () => {
  expect(backing({})).toBeNull();
});
