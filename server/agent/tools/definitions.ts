// Atlas Agent — Tool Definitions (OpenAI & Gemini formats)
//
// Descriptions here are trimmed on purpose: they count against the model's
// prompt token budget on EVERY single request (19 tools x full descriptions
// was a meaningful contributor to a real Groq TPM rate-limit hit on
// 2026-08-11 — see server/agent/providerHealth.ts). Keep them short but
// unambiguous; don't restore verbose example-laden prose without checking
// the token cost.

import type { ChatCompletionTool } from "openai/resources/chat/completions";

/**
 * OpenAI format tool definitions
 */
// The pasted-plan prompt starts the same, because `tripMoney` multiplies by the group. It
// ends with "Use 0 if unknown": there every stop is new, but here a 0 would clear a price.
export const PRICE =
  "Price for one person. For a hotel or travel, the price for everyone. If the text gives a total for the group, divide it by the group size. Send this only when setting or changing the price. Leave it out if unknown. 0 means free.";

const STOP = {
  type: "object",
  properties: {
    id: { type: "string", description: "To keep a stop in replace_day" },
    title: { type: "string" },
    time: { type: "string", description: "Like 7:30 PM" },
    address: { type: "string" },
    type: { type: "string" },
    duration_minutes: { type: "integer" },
    notes: { type: "string" },
    description: { type: "string" },
    cost: { type: "number", description: PRICE },
    entryFee: { type: "number", description: PRICE },
  },
};

export const TRIPMATE_TOOLS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "get_weather",
      description: "Current conditions + 7-day forecast for a location.",
      parameters: {
        type: "object",
        properties: {
          location: { type: "string", description: "City or location" },
          units: { type: "string", enum: ["metric", "imperial"], description: "Default: metric" },
        },
        required: ["location"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "convert_currency",
      description: "Convert an amount between currencies using live rates.",
      parameters: {
        type: "object",
        properties: {
          amount: { type: "number" },
          from: { type: "string", description: "Source currency code" },
          to: { type: "string", description: "Target currency code" },
        },
        required: ["amount", "from", "to"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "translate_text",
      description:
        "Translate text between languages. ALWAYS call this for any translation request, even a simple phrase you already know — never translate from memory.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string" },
          sourceLang: { type: "string", description: "Language code or 'auto' (default)" },
          targetLang: { type: "string", description: "Language code, e.g. 'hi', 'ja', 'fr'" },
        },
        required: ["text", "targetLang"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_places",
      description: "Search hotels, restaurants, or attractions near a location.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          category: { type: "string", enum: ["hotels", "restaurants", "tourist-spots", "general"] },
          location: { type: "string", description: "City or coordinates" },
          maxResults: { type: "integer", description: "Default 5, max 10" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_emergency_info",
      description:
        "National emergency dial numbers (police/ambulance/fire) plus nearby hospitals, police, pharmacies, and embassies for a location. Use this for ANY question about emergency numbers or services — never answer from memory.",
      parameters: {
        type: "object",
        properties: {
          destination: { type: "string", description: "City or country" },
          infoType: {
            type: "string",
            enum: ["hospitals", "police", "pharmacies", "embassies", "all"],
            description: "Default: all",
          },
        },
        required: ["destination"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_travel_hacks",
      description: "Budget-saving tips and economical alternatives for a destination.",
      parameters: {
        type: "object",
        properties: {
          destination: { type: "string" },
          travelStyle: { type: "string", description: "e.g. 'budget', 'luxury'" },
        },
        required: ["destination"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_packing_list",
      description:
        "Generate a categorized packing list from destination, weather, and trip style. With a trip open, its items are added to that trip's list.",
      parameters: {
        type: "object",
        properties: {
          destination: { type: "string" },
          days: { type: "integer" },
          travelStyle: { type: "string" },
          weatherContext: { type: "string", description: "Weather summary if known" },
          activities: { type: "array", items: { type: "string" } },
        },
        required: ["destination", "days", "travelStyle"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "augment_journal",
      description: "Enhance a journal entry with context, suggested tags, and sentiment.",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "Raw journal text" },
          destination: { type: "string" },
        },
        required: ["content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_budget_breakdown",
      description:
        "A suggested split of a total budget by category (accommodation, food, transport, activities, buffer). It knows nothing of what is planned or spent: read the trip for that.",
      parameters: {
        type: "object",
        properties: {
          totalBudget: { type: "number" },
          travelStyle: {
            type: "string",
            enum: ["budget", "standard", "luxury", "adventure", "relaxed", "cultural"],
          },
          currency: { type: "string" },
          origin: { type: "string" },
          destination: { type: "string" },
          travelMedium: { type: "string", description: "flight, train, bus, car" },
        },
        required: ["totalBudget", "travelStyle", "destination"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_trips",
      description:
        "List the user's trips. Call when they say 'my trips'/'current trips' with no trip already open.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_trip_details",
      description: "Fetch full trip details: itinerary, budget, status.",
      parameters: {
        type: "object",
        properties: {
          tripId: { type: "string" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "finalize_trip_plan",
      description:
        "Save a whole new plan over the trip's plan. Send every day of the trip. For anything less, use modify_itinerary. The app asks them to confirm.",
      parameters: {
        type: "object",
        properties: {
          tripId: { type: "string" },
          itinerary: {
            type: "array",
            items: {
              type: "object",
              properties: {
                day: { type: "integer" },
                activities: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      time: { type: "string" },
                      title: { type: "string" },
                      location: { type: "string" },
                      notes: { type: "string" },
                    },
                    required: ["title"],
                  },
                },
              },
            },
          },
        },
        required: ["itinerary"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "modify_itinerary",
      description:
        "Change a trip's plan. Put every change the person asked for in one call, across as many days as needed: they are saved together or not at all. change_activity: send only the fields that change. replace_day: only for a whole new day. fill_locations: the app finds the map location of every stop that has none (leave out dayIndex for the whole trip).",
      parameters: {
        type: "object",
        properties: {
          tripId: { type: "string" },
          changes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                action: {
                  type: "string",
                  enum: [
                    "add_activity",
                    "change_activity",
                    "move_activity",
                    "remove_activity",
                    "replace_day",
                    "fill_locations",
                  ],
                },
                dayIndex: { type: "integer", description: "0-based" },
                toDayIndex: { type: "integer", description: "0-based, for move_activity" },
                activityId: { type: "string", description: "The id of the stop" },
                activity: { ...STOP, description: "The new stop, or the fields to change" },
                activities: { type: "array", items: STOP, description: "For replace_day" },
              },
              required: ["action"],
            },
          },
        },
        required: ["changes"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_user_preferences",
      description: "Get traveler profile: home city, dietary needs, transport, interests.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_user_preferences",
      description: "Update traveler profile with new preferences.",
      parameters: {
        type: "object",
        properties: {
          homeCity: { type: "string" },
          dietaryPreferences: { type: "array", items: { type: "string" } },
          preferredTransport: { type: "string" },
          interests: { type: "array", items: { type: "string" } },
          name: { type: "string" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "manage_packing_list",
      description: "Add/remove/toggle-packed an item, or list the trip's packing list.",
      parameters: {
        type: "object",
        properties: {
          tripId: { type: "string" },
          action: { type: "string", enum: ["add_item", "remove_item", "toggle_packed", "list"] },
          itemName: { type: "string", description: "Required for add_item" },
          itemId: { type: "string", description: "Alternative to itemName" },
          quantity: { type: "integer", description: "For add_item, default 1" },
        },
        required: ["action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_journal_entry",
      description: "Save a new journal entry from conversation content.",
      parameters: {
        type: "object",
        properties: {
          tripId: { type: "string" },
          title: { type: "string" },
          content: { type: "string" },
          dayIndex: { type: "integer", description: "0-based" },
          location: { type: "string" },
        },
        required: ["title", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "manage_expense",
      description:
        "Add, update or remove a trip expense. To change one, use update, never remove and add.",
      parameters: {
        type: "object",
        properties: {
          tripId: { type: "string" },
          action: { type: "string", enum: ["add", "update", "remove"] },
          amount: { type: "number", description: "For add, or the new amount for update" },
          currency: { type: "string", description: "For add, or the new currency for update" },
          category: {
            type: "string",
            enum: ["Accommodation", "Food", "Transport", "Activities", "Shopping", "Other"],
          },
          description: { type: "string", description: "For add, or the new text for update" },
          expenseId: { type: "string", description: "For update and remove" },
        },
        required: ["tripId", "action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "manage_collaborator",
      description:
        "Add a collaborator by email, or remove one. Owner-only. The app asks them to confirm.",
      parameters: {
        type: "object",
        properties: {
          tripId: { type: "string" },
          action: { type: "string", enum: ["add", "remove"] },
          email: { type: "string", description: "For add" },
          role: {
            type: "string",
            enum: ["editor", "viewer"],
            description: "For add, default editor",
          },
          collaboratorId: { type: "string", description: "For remove" },
        },
        required: ["tripId", "action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "collaborate_with_agents",
      description:
        "Delegate a complex multi-part request (e.g. budget + weather + packing) to specialized agents.",
      parameters: {
        type: "object",
        properties: {
          request: { type: "string", description: "The specific request for the agents" },
        },
        required: ["request"],
      },
    },
  },
];
