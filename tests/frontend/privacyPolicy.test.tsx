import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import PrivacyPolicy from "@/pages/support/PrivacyPolicy";

vi.mock("wouter", () => ({
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));

// Every outside service the code calls, and the name people know it by. A new
// host in the code fails the test below until the policy names it.
const SERVICES: Record<string, string> = {
  "generativelanguage.googleapis.com": "Gemini",
  "maps.googleapis.com": "Google Places",
  "www.google.com": "Google Maps",
  "translation.googleapis.com": "Google Translate",
  "api.openweathermap.org": "OpenWeather",
  "tile.openweathermap.org": "OpenWeather",
  "api.open-meteo.com": "Open-Meteo",
  "geocoding-api.open-meteo.com": "Open-Meteo",
  "nominatim.openstreetmap.org": "OpenStreetMap",
  "overpass-api.de": "OpenStreetMap",
  "photon.komoot.io": "Photon",
  "a.tile.opentopomap.org": "OpenTopoMap",
  "tiles.openfreemap.org": "OpenFreeMap",
  "api.heigit.org": "openrouteservice",
  "api.frankfurter.app": "Frankfurter",
  "api.mymemory.translated.net": "MyMemory",
  "en.wikipedia.org": "Wikipedia",
  "commons.wikimedia.org": "Wikipedia",
};

// In the code but switched off: tried only if RESEND_API_KEY is set, and it
// doesn't look set on the live site, whose emails all come from Brevo. Name it in the policy before ever setting that key.
const UNUSED = ["api.resend.com"];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) return /scripts|tests|node_modules/.test(f.name) ? [] : sources(full);
    return /\.tsx?$/.test(f.name) ? [readFileSync(full, "utf8")] : [];
  });
}

describe("Privacy policy", () => {
  it("names every outside service the code calls", () => {
    const root = path.resolve(__dirname, "../..");
    const code = [...sources(path.join(root, "server")), ...sources(path.join(root, "client/src"))];
    // `fetch("https://host/...` and `const url = `https://host/...`.
    const called = new Set(
      code
        .flatMap((s) => [
          ...s.matchAll(
            /(?:fetch\(\s*|url = |URL = |return |baseURL: )[`"]https:\/\/([\w.-]+)\/[^`"]*/g,
          ),
        ])
        .map((m) => m[1]),
    );
    expect(called.size).toBeGreaterThan(5);

    const { container } = render(<PrivacyPolicy />);
    for (const host of called) {
      if (UNUSED.includes(host)) continue;
      expect(SERVICES, `${host} is called but not listed`).toHaveProperty([host]);
      expect(container.textContent).toContain(SERVICES[host]);
    }
    // Called through its own package, so there is no address in our code.
    expect(container.textContent).toContain("Sentry");
    // Our mail server, set on the host (SMTP_HOST), so it isn't in the code either.
    expect(container.textContent).toContain("Brevo delivers our emails");
    expect(container.textContent).not.toContain("Resend");
    expect(container.textContent).not.toContain("OSRM");
  });
});
