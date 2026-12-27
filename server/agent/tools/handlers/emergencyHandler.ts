import type { ToolResult } from "../../types";
import { ANYWHERE_SOS, COUNTRY_SOS } from "@shared/emergencyNumbers";
import { findNearbyHelp } from "../../../services/nearbyHelp";

/** National numbers plus nearby help, saying which lookups failed. */
export async function emergencyHandler(
  args: { destination: string; infoType?: string },
  find = findNearbyHelp,
): Promise<ToolResult> {
  const start = Date.now();
  const took = () => Date.now() - start;
  try {
    const destination = (args.destination || "").trim();
    if (!destination) {
      return { success: false, error: "Destination is required", durationMs: took() };
    }
    const { services, failed, countryCode } = await find(destination);
    // infoType options are plural ("hospitals", "embassies"); kinds are singular.
    const kind = (args.infoType || "all").toLowerCase().replace(/ies$/, "y").replace(/s$/, "");
    const wanted = (type: string) => kind === "all" || type === kind;
    const missing = failed.filter(wanted);
    const numbers = COUNTRY_SOS[countryCode];
    return {
      success: true,
      data: {
        numbers: numbers
          ? { police: numbers.police, ambulance: numbers.medical, fire: numbers.fire }
          : { anyMobile: ANYWHERE_SOS, note: "This country's own numbers aren't known here." },
        nearby: services.filter((s) => wanted(s.type)),
        ...(missing.length && {
          couldNotLookUp: missing,
          note: "These lookups failed. Say so; never say there are none nearby.",
        }),
      },
      durationMs: took(),
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Emergency info fetch failed",
      durationMs: took(),
    };
  }
}
