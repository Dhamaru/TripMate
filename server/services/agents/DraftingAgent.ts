import { NO_TICKET_NAMES } from "../../utils/ticketNames";
import { withRetries, isQuotaError } from "./utils";

export class DraftingAgent {
  private openai: any;
  private geminiHelper: any;

  constructor(services: { openai: any; geminiHelper: any }) {
    this.openai = services.openai;
    this.geminiHelper = services.geminiHelper;
  }

  /**
   * Generates a primary draft itinerary that serves as the baseline for the CriticAgent.
   */
  async generateDraft(
    goalText: string,
    context: Record<string, any>,
    constraints: Record<string, any>,
  ): Promise<any> {
    const startTime = Date.now();
    console.log(`[DraftingAgent] Formulating draft baseline...`);

    const anchors: string[] =
      Array.isArray(context.anchors) && context.anchors.length > 0 ? context.anchors : [];
    const anchorsText =
      anchors.length > 0
        ? `Real local places to PRIORITISE (use as many as possible): ${JSON.stringify(anchors)}`
        : `No pre-fetched anchors available. You MUST use your training knowledge to name real, well-known tourist spots, temples, restaurants, cafes, markets, and attractions that actually exist in ${constraints.destination}.`;

    const prompt = `
      You are an expert travel planner. Generate a REAL, SPECIFIC, day-by-day itinerary for ${constraints.destination}.

      ABSOLUTE RULES — VIOLATION WILL REJECT YOUR RESPONSE:
      ❌ NEVER use generic activity titles like "Wake up", "Dinner", "Lunch", "Breakfast", "Return to accommodation", "Check in", "Rest", or any placeholder that is NOT a real named place.
      ✅ EVERY activity title must be the ACTUAL NAME of a real place (e.g., "Durga Mata Temple", "Under The Wood Restaurant", "Lumbini Park", "Forum Mall").
      ✅ type "restaurant" or "cafe" must be a real restaurant name with its actual address — not just "Local Restaurant" or "Dinner".
      ✅ type "sightseeing"/"temple"/"museum"/"park"/"market" must be a real landmark name.
      ✅ Rotate different restaurants for lunch and dinner each day — no repeats.
      ✅ Include a mix per day: morning temple/attraction → lunch at named restaurant → afternoon market/monument → evening activity → dinner at named restaurant/street food area.
      ✅ EVERY sightseeing/temple/museum/park/market activity must be a DIFFERENT real place across the ENTIRE trip — never reuse the same landmark under a reworded title (e.g. "X Lake" on day 1 and "X Lake View Point" on day 2 is the SAME place and is forbidden). If ${constraints.destination} is small and genuinely doesn't have enough distinct attractions to fill every day, do NOT invent detours to other towns to pad it out — the traveler chose this destination, not a tour of the surrounding region. Instead give the existing real spots more time (a longer, unhurried visit) and fill the rest of the day with a genuine local experience clearly framed as such (a market walk, a boat ride on the same lake, a cooking class, leisure/rest time) rather than a second disguised visit to the same landmark.

      ✅ Keep every stop within a day trip of ${constraints.destination}, and the stops of one day near each other. A place with the same name in another region is the wrong place.
      ❌ NEVER put a trek, climb or expedition that takes more than one day in as a single stop of a few hours. Either give it every full day it really takes, one stop per day naming that day's stage, or leave it out and choose a shorter walk or a viewpoint nearby.

      TRIP CONSTRAINTS:
      ${constraints.origin ? `- Starting from: ${constraints.origin}` : ""}
      - Destination: ${constraints.destination}
      - Duration: EXACTLY ${constraints.days} days (generate ALL ${constraints.days} days, no exceptions)
      - Persons: ${constraints.persons}
      - Travel style: ${constraints.travelStyle}
      ${constraints.travelMedium ? `- Preferred travel medium: ${constraints.travelMedium}` : ""}
      - Budget: ${constraints.budget || "flexible"} ${constraints.currency || "INR"}
      ${
        constraints.limits
          ? `- HARD SPENDING LIMITS (${constraints.currency || "INR"}), already worked out from the budget. Never go over them:
        - Stay: at most ${constraints.limits.perRoomNight} per room per night
        - Food: at most ${constraints.limits.perMeal} per person per meal, so pick places that really charge that or less
        - Entry fees: at most ${constraints.limits.entryFeesPerPerson} per person for the WHOLE trip, so prefer free sights when this is low`
          : ""
      }
      ${
        Array.isArray(constraints.cuisinePreferences) && constraints.cuisinePreferences.length > 0
          ? `- Cuisine preferences: ${constraints.cuisinePreferences.join(", ")} — every restaurant/cafe activity MUST match one of these cuisines, named and real (e.g. a real North Indian vegetarian restaurant, not a generic "local restaurant").`
          : ""
      }
      ${
        Array.isArray(constraints.dietaryPreferences) && constraints.dietaryPreferences.length > 0
          ? `- Dietary requirements: ${constraints.dietaryPreferences.join(", ")} — every restaurant/cafe/food activity MUST accommodate this (e.g. a genuinely vegetarian-friendly restaurant, not one that merely has a token veg option).`
          : ""
      }

      ${anchorsText}

      ${
        constraints.origin
          ? `DAY 1 ARRIVAL — LIVE-REPORTED BUG, DO NOT REPEAT: a real traveler starting from ${constraints.origin} cannot be standing at a ${constraints.destination} landmark at 08:00-09:00 AM on Day 1 — that ignores the actual journey time from ${constraints.origin}. Day 1's first activity "time" MUST start only after a realistic arrival: work out the travel duration implied by ${constraints.travelMedium ? `traveling by ${constraints.travelMedium}` : "the realistic travel mode"} from ${constraints.origin} to ${constraints.destination} (the same duration you state in "travelLogistics.toDestination"), and offset Day 1's first activity time accordingly (e.g. a same-morning flight/train arriving midday means Day 1 starts early-to-mid afternoon; a long overnight or full-day journey means Day 1 should be light or near-empty, with real exploring starting Day 2). Day 1 must also have FEWER activities than a normal day (2-3 at most, not the usual 4-5) — the traveler is arriving and settling in, not doing a full day of sightseeing.`
          : ""
      }

      For every activity you MUST provide:
      1. "title" and "placeName": the REAL NAME of the venue (e.g. "Kanaka Durga Temple", NOT "Temple Visit")
      2. "address": real street/area address
      3. "lat" and "lon": approximate GPS coordinates as floats
      4. "type": one of sightseeing | restaurant | cafe | market | museum | temple | park | travel (a flight, train or other long journey)
      5. "duration_minutes" and "entryFee" as numbers ("entryFee" is the ticket price per person), and for a restaurant or cafe "cost", the price of one meal per person. Leave a price out if you don't know it: 0 means it is known to be free
      6. "time" in "HH:MM AM/PM" format

      ${
        constraints.origin
          ? `TRAVEL LOGISTICS: also include a top-level "travelLogistics" object: { "toDestination": a short real sentence on how to get from ${constraints.origin} to ${constraints.destination}${constraints.travelMedium ? ` by ${constraints.travelMedium}` : ""} (realistic mode, rough duration/cost), "gettingAround": a short real sentence on how travelers actually get around WITHIN ${constraints.destination} day-to-day (e.g. metro/auto-rickshaws/rental scooters/ride-hailing apps — whichever is realistic there) }.`
          : `TRAVEL LOGISTICS: also include a top-level "travelLogistics" object: { "gettingAround": a short real sentence on how travelers actually get around WITHIN ${constraints.destination} day-to-day }.`
      }

      TICKETS AND PASSES: ${NO_TICKET_NAMES}

      ACCOMMODATION: also include a top-level "accommodationSuggestions" array of 2-3 REAL, named places to stay in ${constraints.destination} that fit the ${constraints.limits ? "nightly limit" : "budget"} and travel style — each { "name": real hotel/guesthouse/homestay name, "area": the real neighborhood/area it's in, "priceRange": rough per-night cost in ${constraints.currency || "INR"}, "note": one line on why it fits (location, style, or value) }. Same rule as everywhere else in this prompt: a real, findable name, not "a nice hotel downtown".

      JSON OUTPUT (strict, no extra keys):
      {
        "travelLogistics": { "toDestination": "...", "gettingAround": "..." },
        "accommodationSuggestions": [
          { "name": "The Ferns Vijayawada", "area": "Benz Circle", "priceRange": "3500-4500", "note": "Central, walking distance to restaurants" }
        ],
        "itinerary": [
          {
            "day": 1,
            "theme": "Temples & Local Cuisine",
            "activities": [
              {
                "time": "08:30 AM",
                "title": "Kanaka Durga Temple",
                "placeName": "Kanaka Durga Temple",
                "address": "Indrakeeladri Hill, Vijayawada, Andhra Pradesh",
                "lat": 16.5193,
                "lon": 80.6305,
                "type": "temple",
                "entryFee": 0,
                "cost": 0,
                "duration_minutes": 90
              },
              {
                "time": "11:00 AM",
                "title": "Prakasam Barrage",
                "placeName": "Prakasam Barrage",
                "address": "Krishna River, Vijayawada",
                "lat": 16.5124,
                "lon": 80.6217,
                "type": "sightseeing",
                "entryFee": 0,
                "cost": 0,
                "duration_minutes": 60
              },
              {
                "time": "01:00 PM",
                "title": "Babai Hotel",
                "placeName": "Babai Hotel",
                "address": "Governorpet, Vijayawada",
                "lat": 16.5062,
                "lon": 80.6480,
                "type": "restaurant",
                "entryFee": 0,
                "cost": 200,
                "duration_minutes": 60
              },
              {
                "time": "03:00 PM",
                "title": "Victoria Jubilee Museum",
                "placeName": "Victoria Jubilee Museum",
                "address": "Bandar Road, Vijayawada",
                "lat": 16.5088,
                "lon": 80.6399,
                "type": "museum",
                "entryFee": 20,
                "cost": 0,
                "duration_minutes": 90
              },
              {
                "time": "07:30 PM",
                "title": "Under The Wood",
                "placeName": "Under The Wood Restaurant",
                "address": "Benz Circle, Vijayawada",
                "lat": 16.5116,
                "lon": 80.6390,
                "type": "restaurant",
                "entryFee": 0,
                "cost": 400,
                "duration_minutes": 75
              }
            ]
          }
        ]
      }
    `;

    try {
      // Primary Route: Gemini for rich context Drafting
      console.log(`[DraftingAgent] Engaging Gemini (Primary Drafter)`);
      const draftText: any = await withRetries(
        () => this.geminiHelper(prompt, "application/json"),
        3,
        2000,
      );

      const latency = Date.now() - startTime;
      console.log(`[DraftingAgent] Initial draft generated in ${latency}ms`);

      return {
        success: true,
        source: "gemini",
        rawDraft: typeof draftText === "string" ? JSON.parse(draftText) : draftText,
        telemetry: { drafterLatencyMs: latency },
      };
    } catch (geminiError) {
      // Fallback model shares the same key — a quota error would just repeat.
      if (isQuotaError(geminiError)) throw geminiError;
      console.warn(`[DraftingAgent] Gemini failed. Falling back to OpenAI...`, geminiError);

      try {
        const openaiStart = Date.now();
        const fallbackRes: any = await withRetries(
          () =>
            this.openai.chat.completions.create({
              model: "gemini-3.6-flash",
              response_format: { type: "json_object" },
              // System-only messages 400 on Gemini's OpenAI-compat endpoint
              // (empty `contents` once the system turn is stripped out) —
              // no separate system/user split here, so send it as user.
              messages: [{ role: "user", content: prompt }],
            }),
          2,
          3000,
        );

        const latency = Date.now() - openaiStart;
        return {
          success: true,
          source: "openai_fallback",
          rawDraft: JSON.parse(fallbackRes.choices[0].message.content || "[]"),
          telemetry: { drafterLatencyMs: latency, degraded: true },
        };
      } catch (openaiError) {
        console.error(
          `[DraftingAgent] FATAL Drafting Error: Both primary and fallback LLMs failed.`,
        );
        throw new Error("Drafting phase completely failed.");
      }
    }
  }
}
