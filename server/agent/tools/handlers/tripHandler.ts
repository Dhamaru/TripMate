// Trip Handler — getTrip + updateItineraryDay with chronological validation

import type { ToolResult } from "../../types";
import { TripModel, UserModel } from "@shared/schema";
import { hasCities, placeOn, placesOf } from "@shared/places";
import { requireTripAccessAsync } from "../rbac";

export async function tripHandler(
  args: {
    tripId: string;
    action?: "get";
  },
  contextUserId?: string,
): Promise<ToolResult> {
  const start = Date.now();
  try {
    const tripId = (args.tripId || "").trim();
    const userId = (contextUserId || "").trim();

    if (!tripId || !userId) {
      return {
        success: false,
        error: "tripId and authenticated userId are required",
        durationMs: Date.now() - start,
      };
    }

    // get_trip_details only. "update_day" was dead (no tool definition, no executor dispatch, no callers).
    const access = await requireTripAccessAsync(userId, tripId, "viewer", TripModel);
    if (!access) {
      return {
        success: false,
        error: "Trip not found or access denied",
        durationMs: Date.now() - start,
      };
    }
    const doc = access.trip as any;

    // Default action: just return trip details
    if (!args.action || args.action === "get") {
      // Atlas fetches this every turn ("🗺 Trip details fetched") but
      // cuisine/dietary preferences were never in the payload at all
      // — live-reported: a vegetarian profile + cuisine likes had no
      // effect on what Atlas suggested. Trip-level prefs are the
      // source of truth (set at trip creation, can diverge from the
      // profile afterward on purpose); only fall back to the
      // profile's own defaults when the trip has none set at all —
      // covers a trip created before this preference existed, or via
      // Import My Plan, which never asks for them.
      let cuisinePreferences = doc.cuisinePreferences;
      let dietaryPreferences = doc.dietaryPreferences;
      if (!cuisinePreferences?.length && !dietaryPreferences?.length) {
        const user = await UserModel.findById(userId)
          .select("cuisinePreferences dietaryPreferences")
          .lean();
        if (user) {
          cuisinePreferences = user.cuisinePreferences;
          dietaryPreferences = user.dietaryPreferences;
        }
      }

      return {
        success: true,
        data: {
          id: doc._id,
          destination: doc.destination,
          // Which days are in which city, on a trip with several.
          ...(hasCities(doc) && {
            cities: placesOf(doc).map(({ name, days, fare }) => ({
              name,
              days,
              fareToGetHere: fare,
            })),
          }),
          days: doc.days,
          groupSize: doc.groupSize,
          budget: doc.budget,
          currency: doc.currency || "INR",
          travelStyle: doc.travelStyle,
          // Live-reported: a trip that's genuinely both cultural AND
          // culinary had no way to say so, and Atlas only ever saw one
          // style even after the picker was fixed to allow multiple.
          // Include the full set when it exists so Atlas's suggestions/
          // modifications account for every mood the traveler picked, not
          // just the first one.
          travelStyles:
            Array.isArray((doc as any).travelStyles) && (doc as any).travelStyles.length > 0
              ? (doc as any).travelStyles
              : [doc.travelStyle],
          transportMode: doc.transportMode,
          status: doc.status,
          startDate: doc.startDate,
          endDate: doc.endDate,
          // Vote maps are keyed by account id (an email for Google sign-ups)
          // and this goes to Gemini, so they stay out.
          itinerary: (doc.itinerary || []).map((day: any, i: number) => {
            const plain = typeof day?.toObject === "function" ? day.toObject() : day;
            return {
              ...plain,
              // `location` is what a pasted plan said, before anyone changed the cities.
              ...(hasCities(doc) && { city: placeOn(doc, i).name, location: undefined }),
              activities: (plain?.activities || []).map(
                // Whether a stop is on the map is useful; the numbers only invite guesses.
                ({ userVotes: _votes, lat, lon, latitude, longitude, ...activity }: any) => ({
                  ...activity,
                  hasMapLocation: (lat ?? latitude) != null && (lon ?? longitude) != null,
                }),
              ),
            };
          }),
          expenses: doc.expenses || [],
          notes: doc.notes,
          costBreakdown: doc.costBreakdown,
          cuisinePreferences: cuisinePreferences || [],
          dietaryPreferences: dietaryPreferences || [],
        },
        durationMs: Date.now() - start,
      };
    }

    return {
      success: false,
      error: `Unknown action: ${args.action}`,
      durationMs: Date.now() - start,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Trip operation failed",
      durationMs: Date.now() - start,
    };
  }
}
