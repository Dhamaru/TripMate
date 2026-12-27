import { describe, it, expect } from "vitest";
import { emergencyHandler } from "../../../server/agent/tools/handlers/emergencyHandler";
import type { NearbyHelp } from "../../../server/services/nearbyHelp";

const at = { address: "", coordinates: { lat: 0, lon: 0 } };
const answer = (over: Partial<NearbyHelp>) => async (): Promise<NearbyHelp> => ({
  services: [
    { id: "a", type: "pharmacy", name: "A", ...at },
    { id: "b", type: "hospital", name: "B", ...at },
  ],
  failed: [],
  countryCode: "FR",
  ...over,
});

describe("emergencyHandler", () => {
  it("gives the country's own numbers and maps plural infoType to kinds", async () => {
    const { data }: any = await emergencyHandler(
      { destination: "Paris", infoType: "pharmacies" },
      answer({}),
    );
    expect(data.numbers).toEqual({ police: "17", ambulance: "15", fire: "18" });
    expect(data.nearby.map((s: any) => s.name)).toEqual(["A"]);
    expect(data).not.toHaveProperty("couldNotLookUp");
  });

  it("tells Atlas which lookups failed, and only the ones it asked about", async () => {
    const find = answer({ services: [], failed: ["hospital"], countryCode: "DEFAULT" });
    const all: any = await emergencyHandler({ destination: "Rome" }, find);
    expect(all.data.couldNotLookUp).toEqual(["hospital"]);
    expect(all.data.numbers.anyMobile).toBe("112");
    const police: any = await emergencyHandler({ destination: "Rome", infoType: "police" }, find);
    expect(police.data).not.toHaveProperty("couldNotLookUp");
  });
});
