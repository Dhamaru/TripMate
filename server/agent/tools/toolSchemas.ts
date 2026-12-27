import { z } from "zod";
import { isSafeUserId } from "./rbac";

// Reject Mongo operators / prototype pollution keys in any object payload.
const mongoOperatorKey = /^\$|\./;

function assertNoMongoOperators(value: unknown, path = "args"): void {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertNoMongoOperators(value[i], `${path}[${i}]`);
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        mongoOperatorKey.test(k) ||
        k === "__proto__" ||
        k === "constructor" ||
        k === "prototype"
      ) {
        throw new Error(`Invalid field "${k}" in ${path}`);
      }
      assertNoMongoOperators(v, `${path}.${k}`);
    }
  }
}

export const safeIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid id");
const safeString = z.string().trim().min(1).max(500);
const safeOptionalString = z.string().trim().max(2000).optional();
const safeEmail = z.string().trim().email().max(320);
const safeRole = z.enum(["editor", "viewer"]);

const noUnknownKeys = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

export const weatherArgsSchema = noUnknownKeys({
  location: safeString,
  units: z.enum(["metric", "imperial"]).optional(),
});

export const currencyArgsSchema = noUnknownKeys({
  amount: z.number().finite().positive().max(1_000_000_000),
  from: z
    .string()
    .trim()
    .min(3)
    .max(10)
    .regex(/^[A-Za-z]+$/),
  to: z
    .string()
    .trim()
    .min(3)
    .max(10)
    .regex(/^[A-Za-z]+$/),
});

export const translateArgsSchema = noUnknownKeys({
  text: z.string().trim().min(1).max(5000),
  sourceLang: z.string().trim().min(2).max(32).optional(),
  targetLang: z.string().trim().min(2).max(32),
});

export const placesArgsSchema = noUnknownKeys({
  query: safeString,
  category: z.string().trim().max(100).optional(),
  location: z.string().trim().max(200).optional(),
  maxResults: z.number().int().min(1).max(10).optional(),
});

export const emergencyArgsSchema = noUnknownKeys({
  destination: safeString,
  infoType: z.string().trim().max(50).optional(),
});

export const travelHacksArgsSchema = noUnknownKeys({
  destination: safeString,
  travelStyle: z.string().trim().max(50).optional(),
});

export const budgetArgsSchema = noUnknownKeys({
  totalBudget: z.number().finite().positive().max(1_000_000_000),
  travelStyle: z.string().trim().min(1).max(50),
  currency: z.string().trim().min(3).max(10).optional(),
  tripId: safeIdSchema.optional(),
  origin: z.string().trim().max(200).optional(),
  destination: z.string().trim().max(200).optional(),
  travelMedium: z.string().trim().max(100).optional(),
});

export const packingGenerateArgsSchema = noUnknownKeys({
  destination: safeString,
  days: z.number().int().min(1).max(365),
  travelStyle: z.string().trim().min(1).max(50),
  weatherContext: z.string().trim().max(2000).optional(),
  activities: z.array(z.string().trim().max(200)).max(100).optional(),
  tripId: safeIdSchema.optional(),
});

export const augmentJournalArgsSchema = noUnknownKeys({
  content: z.string().trim().min(1).max(20000),
  destination: z.string().trim().max(200).optional(),
});

export const listTripsArgsSchema = noUnknownKeys({});

export const getTripDetailsArgsSchema = noUnknownKeys({
  tripId: safeIdSchema.optional(),
});

export const finalizeTripPlanArgsSchema = noUnknownKeys({
  tripId: safeIdSchema.optional(),
  itinerary: z
    .array(
      z.object({
        day: z.number().int().min(1).max(366).optional(),
        dayIndex: z.number().int().min(0).max(365).optional(),
        activities: z
          .array(z.lazy(() => stopSchema))
          .max(100)
          .optional(),
      }),
    )
    .min(1)
    .max(60),
});

const text = (max: number) => z.string().trim().max(max).optional();
const price = z.coerce.number().finite().min(0).max(1_000_000_000).optional();
// Everything Atlas may say about a stop. Anything else it sends is dropped, map
// coordinates above all: the server looks those up.
const stopSchema = z.object({
  id: z.string().trim().min(1).max(200).optional(),
  title: text(300),
  placeName: text(300),
  time: text(40),
  address: text(500),
  location: text(500),
  type: text(60),
  category: text(60),
  duration_minutes: z.coerce.number().int().min(1).max(1440).optional(),
  notes: text(2000),
  description: text(2000),
  cost: price,
  entryFee: price,
});
const daySchema = z.number().int().min(0).max(365);
const stopChangeSchema = z.preprocess(
  // Its name until December 2026, which the model may still use.
  (v: any) => (v?.action === "swap_activities" ? { ...v, action: "change_activity" } : v),
  z.object({
    action: z.enum([
      "add_activity",
      "change_activity",
      "move_activity",
      "remove_activity",
      "replace_day",
      "fill_locations",
    ]),
    dayIndex: daySchema.optional(),
    toDayIndex: daySchema.optional(),
    activityId: z.string().trim().min(1).max(200).optional(),
    activity: stopSchema.optional(),
    activities: z.array(stopSchema).max(100).optional(),
  }),
);

/** A list of changes. One change sent without the list around it is read as a list of one. */
export const modifyItineraryArgsSchema = z.preprocess(
  (v: any) => {
    if (!v || typeof v !== "object" || v.changes || !v.action) return v;
    const { tripId, ...change } = v;
    return { ...(tripId !== undefined && { tripId }), changes: [change] };
  },
  noUnknownKeys({
    tripId: safeIdSchema.optional(),
    changes: z.array(stopChangeSchema).min(1).max(100),
  }),
);

export const getUserPreferencesArgsSchema = noUnknownKeys({});
export const updateUserPreferencesArgsSchema = noUnknownKeys({
  homeCity: z.string().trim().max(200).optional(),
  dietaryPreferences: z.array(z.string().trim().max(100)).max(50).optional(),
  preferredTransport: z.string().trim().max(100).optional(),
  interests: z.array(z.string().trim().max(100)).max(50).optional(),
  name: z.string().trim().max(200).optional(),
});

export const managePackingListArgsSchema = noUnknownKeys({
  tripId: safeIdSchema.optional(),
  action: z.enum(["add_item", "remove_item", "toggle_packed", "list"]),
  itemName: z.string().trim().min(1).max(200).optional(),
  itemId: safeIdSchema.optional(),
  quantity: z.number().int().min(1).max(100).optional(),
});

export const createJournalEntryArgsSchema = noUnknownKeys({
  tripId: safeIdSchema.optional(),
  title: z.string().trim().min(1).max(300),
  content: z.string().trim().min(1).max(20000),
  dayIndex: z.number().int().min(0).max(365).optional(),
  location: z.string().trim().max(300).optional(),
});

export const manageExpenseArgsSchema = noUnknownKeys({
  tripId: safeIdSchema.optional(),
  action: z.enum(["add", "update", "remove"]),
  amount: z.number().finite().positive().max(1_000_000_000).optional(),
  currency: z.string().trim().min(3).max(10).optional(),
  category: z.string().trim().max(100).optional(),
  description: z.string().trim().max(500).optional(),
  expenseId: z.string().trim().min(1).max(200).optional(),
});

export const manageCollaboratorArgsSchema = noUnknownKeys({
  tripId: safeIdSchema.optional(),
  action: z.enum(["add", "remove"]),
  email: safeEmail.optional(),
  role: safeRole.optional(),
  // A person's id, which for a Google account is their email address.
  collaboratorId: z.string().trim().refine(isSafeUserId, "Invalid id").optional(),
});

export const collaborateWithAgentsArgsSchema = noUnknownKeys({
  request: z.string().trim().min(1).max(5000),
});

export const toolSchemas: Record<string, z.ZodTypeAny> = {
  get_weather: weatherArgsSchema,
  convert_currency: currencyArgsSchema,
  translate_text: translateArgsSchema,
  search_places: placesArgsSchema,
  get_emergency_info: emergencyArgsSchema,
  get_travel_hacks: travelHacksArgsSchema,
  generate_packing_list: packingGenerateArgsSchema,
  augment_journal: augmentJournalArgsSchema,
  get_budget_breakdown: budgetArgsSchema,
  list_trips: listTripsArgsSchema,
  get_trip_details: getTripDetailsArgsSchema,
  finalize_trip_plan: finalizeTripPlanArgsSchema,
  modify_itinerary: modifyItineraryArgsSchema,
  get_user_preferences: getUserPreferencesArgsSchema,
  update_user_preferences: updateUserPreferencesArgsSchema,
  manage_packing_list: managePackingListArgsSchema,
  create_journal_entry: createJournalEntryArgsSchema,
  manage_expense: manageExpenseArgsSchema,
  manage_collaborator: manageCollaboratorArgsSchema,
  collaborate_with_agents: collaborateWithAgentsArgsSchema,
};

export function parseToolArgs<T>(name: string, args: unknown): T {
  assertNoMongoOperators(args, "args");
  const schema = toolSchemas[name];
  if (!schema) {
    throw new Error(`No schema registered for tool ${name}`);
  }
  return schema.parse(args) as T;
}
