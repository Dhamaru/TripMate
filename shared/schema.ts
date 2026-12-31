import mongoose, { Schema, Document, Model } from "mongoose";
import { z } from "zod";
import { DAYS_MAX, MONEY_MAX, PLACES_MAX } from "./constants";
import { sameCity, type Place } from "./places";

const baseToJSON = {
  virtuals: true,
  versionKey: false,
  transform: (_doc: unknown, ret: Record<string, unknown>) => {
    ret.id = ret._id;
    delete ret._id;
    // Shared across all models; only User documents carry these, but
    // deleting a missing key is a harmless no-op — never let a password
    // hash or reset token leave the server in a JSON response.
    delete ret.password;
    delete ret.resetPasswordToken;
    delete ret.resetPasswordExpires;
    return ret;
  },
} as const;

export interface IBaseUser {
  _id?: string;
  id: string;
  email?: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  profileImageUrl?: string;
  avatar?: string;
  phoneNumber?: string;
  resetPasswordToken?: string;
  resetPasswordExpires?: Date;
  failedLoginAttempts?: number;
  lockUntil?: Date;
  isGuest?: boolean;
  isRoomGuest?: boolean;
  homeCity?: string;
  dietaryPreferences?: string[];
  cuisinePreferences?: string[];
  preferredTransport?: string;
  interests?: string[];
  googleConnected?: boolean;
  googleId?: string;
  mutedNotificationTypes?: string[];
  timeZone?: string;
  /** When they said they're 18 or over and agreed to the terms and privacy policy. */
  agreedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IUser extends Omit<IBaseUser, "_id">, Document<string> {
  id: string;
}

const userSchema = new Schema<IUser>(
  {
    _id: { type: String, required: true },
    email: { type: String },
    password: { type: String },
    firstName: { type: String },
    lastName: { type: String },
    profileImageUrl: { type: String },
    avatar: { type: String },
    phoneNumber: { type: String },
    resetPasswordToken: { type: String },
    resetPasswordExpires: { type: Date },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date },
    isGuest: { type: Boolean, default: false },
    isRoomGuest: { type: Boolean, default: false },
    homeCity: { type: String },
    dietaryPreferences: { type: [String], default: [] },
    cuisinePreferences: { type: [String], default: [] },
    preferredTransport: { type: String },
    interests: { type: [String], default: [] },
    googleConnected: { type: Boolean, default: false },
    googleId: { type: String },
    mutedNotificationTypes: { type: [String], default: [] },
    // As their device last said, for when to notify them. Never shown to others.
    timeZone: { type: String, select: false },
    agreedAt: { type: Date },
  },
  {
    timestamps: true,
    _id: false,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

// unique:true closes a TOCTOU gap in signup: two concurrent requests with
// the same email both pass the controller's findOne-duplicate-check before
// either write lands, since that check and the create() aren't atomic.
// Verified no existing duplicate emails in production before adding this.
userSchema.index({ email: 1 }, { unique: true, sparse: true });

export const UserModel: Model<IUser> = mongoose.model<IUser>("User", userSchema);

export const insertUserSchema = z.object({
  _id: z.string().min(1),
  email: z.string().email().optional(),
  password: z.string().optional(),
  firstName: z.string().trim().optional(),
  lastName: z.string().trim().optional(),
  profileImageUrl: z.string().url().optional(),
  avatar: z.string().optional(),
  phoneNumber: z.string().trim().optional(),
  resetPasswordToken: z.string().optional(),
  resetPasswordExpires: z.coerce.date().optional(),
  failedLoginAttempts: z.number().optional(),
  lockUntil: z.coerce.date().optional(),
  isGuest: z.boolean().optional(),
  homeCity: z.string().optional(),
  dietaryPreferences: z.array(z.string()).optional(),
  cuisinePreferences: z.array(z.string()).optional(),
  preferredTransport: z.string().optional(),
  interests: z.array(z.string()).optional(),
  googleConnected: z.boolean().optional(),
  googleId: z.string().optional(),
});
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = IBaseUser;

export interface ISession extends Document {
  userId: string;
  sessionId: string;
  tokenHash: string;
  device?: string;
  ip?: string;
  userAgent?: string;
  createdAt: Date;
  expiresAt: Date;
  revoked: boolean;
}

const sessionSchema = new Schema<ISession>(
  {
    userId: { type: String, required: true, ref: "User", index: true },
    sessionId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true },
    device: { type: String },
    ip: { type: String },
    userAgent: { type: String },
    // TTL index: Mongo auto-deletes the doc once expiresAt passes, so revoked/
    // expired session rows don't accumulate forever with no cleanup job.
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    revoked: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

sessionSchema.index({ userId: 1, sessionId: 1 }, { unique: true });

export const SessionModel: Model<ISession> = mongoose.model<ISession>("Session", sessionSchema);

export type TripStatus = "planning" | "active" | "completed";
export type TravelStyle =
  "budget" | "standard" | "luxury" | "adventure" | "relaxed" | "family" | "cultural" | "culinary";

export interface IExpense {
  id: string;
  amount: number;
  currency: string;
  category: "Accommodation" | "Food" | "Transport" | "Activities" | "Shopping" | "Other";
  description: string;
  date: Date;
}

export interface IItineraryActivity {
  id: string;
  time?: string;
  title: string;
  location?: string;
  address?: string; // AI provided address
  lat?: number;
  lon?: number;
  notes?: string;
  votes?: number; // Fix 16: Collaborative Vibe Voting — net total, derived from userVotes
  userVotes?: Record<string, 1 | -1>; // per-userId vote — server's source of truth for `votes`
  vibeSignals?: string[]; // e.g. ["Too expensive", "Hidden gem"]
  dietCheck?: string[]; // food needs this stop may not meet, e.g. ["Vegan"]
  // unknown here breaks every ItineraryManager call site that reads/renders
  // arbitrary AI-generated activity fields (React needs a concrete
  // ReactNode-compatible type, not unknown, for the values it displays).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any; // Flexible for additional fields
}

export interface IItineraryDay {
  dayIndex: number; // 0-based index
  day?: number; // 1-based day number (from AI)
  date?: Date;
  activities: IItineraryActivity[];
  reasoning?: string; // Stage 5: Explainability
}
export interface ICollaborator {
  userId: string;
  role: "editor" | "viewer";
  joinedAt: Date;
  /** Can't make it: still in the room, but their votes don't count. */
  out?: boolean;
}

/** Who took a trip's photo and on what terms. Set by the server only. */
export interface ImageCredit {
  author: string;
  license: string;
  licenseUrl?: string;
  sourceUrl: string;
}

export interface ITrip extends Document {
  id: string;
  userId: string;
  origin?: string;
  /** The first place. Its cities, when there are several, are in `places`. */
  destination: string;
  /** Two to five cities in order. Unset for a trip to one place. See shared/places.ts. */
  places?: Place[];
  imageUrl?: string;
  imageCaption?: string;
  imageCredit?: ImageCredit;
  currency?: string;
  budget?: number;
  days: number;
  groupSize: number;
  travelStyle: TravelStyle;
  // Live-reported: a traveler planning both a cultural AND a culinary trip
  // had no way to pick both — the picker only ever let one style through.
  // Additive, not a replacement for travelStyle above: every existing
  // consumer that reads the singular field keeps working unchanged (it's
  // kept as travelStyles[0], the "primary" style) while the itinerary
  // generator and Atlas read the full list when it's present.
  travelStyles?: TravelStyle[];
  transportMode?: string;
  isInternational?: boolean;
  // What was asked at trip-creation time — kept independent of the user's
  // profile-level preferences (shared/schema.ts IBaseUser), which can
  // change later and shouldn't retroactively alter an already-planned
  // trip's restaurant suggestions.
  cuisinePreferences?: string[];
  dietaryPreferences?: string[];
  status: TripStatus;
  startDate?: Date;
  endDate?: Date;
  remindersSent?: string[];
  timeZone?: { place: string; name: string };
  /** The same for each city of a trip with several. */
  timeZones?: { place: string; name: string }[];
  itinerary?: IItineraryDay[];
  // Guard so the background coordinate-backfill (AI-generated activities
  // have no lat/lon until geocoded — see backfillActivityCoords in
  // trips.controller.ts) doesn't re-attempt on every view for activities
  // whose location text just doesn't geocode. Was a plain one-shot
  // boolean — acceptance-review finding: that made it a ONE-SHOT PER
  // TRIP, EVER, so a trip already viewed once (backfill ran, flag set)
  // permanently stopped backfilling any activity added afterwards —
  // live-reproduced with an Atlas-added activity that never got a map
  // pin. Now records the activity count the last attempt covered;
  // getTrip re-arms whenever that count has grown.
  coordsBackfillAttempted?: boolean;
  coordsBackfillActivityCount?: number;
  expenses?: IExpense[];
  collaborators?: ICollaborator[];
  notes?: string;
  aiPlanMarkdown?: string;
  isDraft?: boolean;
  syncStatus?: "synced" | "pending" | "conflict";
  costBreakdown?: Record<string, unknown>;
  // Round-trip origin->destination estimate in the trip currency; unset =
  // not computed yet, 0 = none (same city, no geocode, or removed by user).
  // See server/services/transitEstimate.ts.
  transitEstimate?: number;
  shareId?: string;
  isPublic?: boolean;
  inviteToken?: string;
  inviteEnabled?: boolean;
  inviteExpiresAt?: Date;
  left?: Array<{
    id: string;
    userId: string;
    name: string;
    guest: boolean;
    token: string;
    at: Date;
  }>;
  counted?: { shared?: boolean; voted?: boolean; guestVoted?: boolean };
  voting?: Voting;
  createdAt: Date;
  updatedAt: Date;
}

/** A trip's deadline and what the vote settled. Trips without a deadline have none. */
export interface Voting {
  /** Unset once reopened without a deadline. */
  closesAt?: Date;
  /** Set when the vote is counted. */
  closedAt?: Date;
  /** Stops with a tie or no votes: the organiser's to settle. */
  toDecide?: string[];
  /** Stops taken out of the plan by the vote or the organiser, whole. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  skipped?: Array<{ dayIndex: number; activity: any }>;
  /** Who has had the one reminder. Never sent to the browser. */
  reminded?: string[];
}

const tripSchema = new Schema<ITrip>(
  {
    userId: { type: String, required: true, ref: "User", index: true },
    origin: { type: String },
    destination: { type: String, required: true },
    places: {
      type: [{ _id: false, id: String, name: String, days: Number, fare: Number }],
      default: undefined,
    },
    imageUrl: { type: String },
    imageCaption: { type: String },
    imageCredit: {
      type: new Schema<ImageCredit>(
        { author: String, license: String, licenseUrl: String, sourceUrl: String },
        { _id: false },
      ),
    },
    currency: { type: String, default: "INR" },
    budget: { type: Number, min: 0 },
    days: { type: Number, required: true, min: 1 },
    groupSize: { type: Number, required: true, min: 1 },
    travelStyle: {
      type: String,
      required: true,
      enum: [
        "budget",
        "standard",
        "luxury",
        "adventure",
        "relaxed",
        "family",
        "cultural",
        "culinary",
      ],
      default: "standard",
    },
    travelStyles: {
      type: [String],
      enum: [
        "budget",
        "standard",
        "luxury",
        "adventure",
        "relaxed",
        "family",
        "cultural",
        "culinary",
      ],
      default: undefined,
    },
    transportMode: { type: String },
    isInternational: { type: Boolean, default: false },
    cuisinePreferences: { type: [String], default: [] },
    dietaryPreferences: { type: [String], default: [] },
    status: {
      type: String,
      required: true,
      enum: ["planning", "active", "completed"],
      default: "planning",
      index: true,
    },
    startDate: { type: Date },
    endDate: { type: Date },
    // Milestones the daily reminder job has already sent for this trip
    // ("T-7" / "T-3" / "T-1" / "start") — so a re-run never double-sends.
    remindersSent: { type: [String], default: [] },
    // The destination's time zone and the destination it was looked up for
    // (server/services/tripClock.ts). Never sent to the browser.
    timeZone: { type: { place: String, name: String }, _id: false, select: false },
    timeZones: {
      type: [{ place: String, name: String, _id: false }],
      default: undefined,
      select: false,
    },
    itinerary: { type: Schema.Types.Mixed },
    coordsBackfillAttempted: { type: Boolean, default: false },
    coordsBackfillActivityCount: { type: Number, default: 0 },
    expenses: [
      {
        id: { type: String, required: true },
        amount: { type: Number, required: true },
        currency: { type: String, required: true },
        category: { type: String, required: true },
        description: { type: String, default: "" },
        date: { type: Date, default: Date.now },
      },
    ],
    collaborators: [
      {
        userId: { type: String, required: true, ref: "User" },
        role: { type: String, required: true, enum: ["editor", "viewer"], default: "editor" },
        joinedVia: { type: String, enum: ["email", "invite"], default: "email" },
        joinedAt: { type: Date, default: Date.now },
        out: { type: Boolean },
      },
    ],
    notes: { type: String },
    aiPlanMarkdown: { type: String },
    costBreakdown: { type: Schema.Types.Mixed }, // JSON object for budget details
    transitEstimate: { type: Number, min: 0 },
    shareId: { type: String, unique: true, sparse: true },
    isPublic: { type: Boolean, default: false },
    inviteToken: { type: String, unique: true, sparse: true },
    inviteEnabled: { type: Boolean, default: false },
    inviteExpiresAt: { type: Date },
    // Who left, and by which link they can't come back (server/services/leftTrip.ts).
    // Only the organiser is ever told.
    left: {
      type: [
        {
          _id: false,
          id: String,
          userId: String,
          name: String,
          guest: Boolean,
          token: String,
          at: Date,
        },
      ],
      select: false,
      default: undefined,
    },
    // Steps already in the daily totals (server/services/dailyCounts.ts), so a
    // trip counts once. Never sent to the browser.
    counted: {
      type: { shared: Boolean, voted: Boolean, guestVoted: Boolean },
      _id: false,
      select: false,
    },
    // Set only by the organiser (server/services/voting.ts).
    voting: {
      type: {
        closesAt: Date,
        closedAt: Date,
        toDecide: { type: [String], default: undefined },
        skipped: { type: [Schema.Types.Mixed], default: undefined },
        reminded: { type: [String], select: false, default: undefined },
      },
      _id: false,
      default: undefined,
    },
    // Zod's insertTripSchema has validated and accepted these on every write
    // since they were added, but Mongoose (strict mode, the default) was
    // silently dropping both — trip.isDraft/syncStatus always read back as
    // undefined regardless of what was actually sent.
    isDraft: { type: Boolean, default: false },
    syncStatus: { type: String, enum: ["synced", "pending", "conflict"], default: "synced" },
  },
  {
    timestamps: true,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

tripSchema.index({ userId: 1, createdAt: -1 });
tripSchema.index({ userId: 1, status: 1 });
// Most trip queries are $or [owner, collaborator]; without this the
// collaborator branch scanned the whole collection.
tripSchema.index({ "collaborators.userId": 1 });
tripSchema.index({ destination: 1 }, { sparse: true });
tripSchema.index({ "voting.closesAt": 1 }, { sparse: true });

export const TripModel: Model<ITrip> = mongoose.model<ITrip>("Trip", tripSchema);

/** The cities of a trip as someone sends them. New ones have no id yet. */
export const placesSchema = z
  .array(
    z.object({
      id: z.string().max(40).optional(),
      name: z.string().trim().min(1, "Name every city.").max(200),
      days: z.number().int().min(1, "Each city needs at least one day.").max(DAYS_MAX),
      fare: z.number().min(0).max(MONEY_MAX, "That fare is too big.").optional(),
    }),
  )
  .min(1)
  .max(PLACES_MAX, `A trip can have up to ${PLACES_MAX} cities.`)
  .refine((all) => all.reduce((n, p) => n + p.days, 0) <= DAYS_MAX, {
    message: `A trip can be up to ${DAYS_MAX} days.`,
  })
  .refine((all) => all.every((p, i) => !i || !sameCity(p.name, all[i - 1].name)), {
    message: "The same city is there twice in a row. Give it more days instead.",
  })
  .refine(
    (all) => new Set(all.flatMap((p) => p.id ?? [])).size === all.filter((p) => p.id).length,
    {
      message: "A city is there twice.",
    },
  );

export const insertTripSchema = z.object({
  userId: z.string().min(1),
  origin: z.string().optional(),
  destination: z.string().min(1),
  places: placesSchema.optional(),
  imageUrl: z.string().url().optional(),
  currency: z.string().default("INR").optional(),
  budget: z.coerce.number().min(0).optional(),
  days: z.coerce.number().int().min(1),
  groupSize: z.coerce.number().int().min(1),
  travelStyle: z
    .enum([
      "budget",
      "standard",
      "luxury",
      "adventure",
      "relaxed",
      "family",
      "cultural",
      "culinary",
    ])
    .default("standard"),
  travelStyles: z
    .array(
      z.enum([
        "budget",
        "standard",
        "luxury",
        "adventure",
        "relaxed",
        "family",
        "cultural",
        "culinary",
      ]),
    )
    .min(1)
    .optional(),
  transportMode: z.string().optional(),
  isInternational: z.coerce.boolean().optional(),
  cuisinePreferences: z.array(z.string()).optional(),
  dietaryPreferences: z.array(z.string()).optional(),
  status: z.enum(["planning", "active", "completed"]).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  itinerary: z
    .array(
      z
        .object({
          dayIndex: z.number().int().min(0).optional(), // Make optional if AI doesn't provide it
          day: z.number().int().min(1).optional(), // Allow 'day' from AI
          date: z.coerce.date().optional(),
          activities: z
            .array(
              z
                .object({
                  id: z.string().optional(),
                  time: z.string().optional(),
                  title: z.string().min(1),
                  location: z.string().optional(),
                  address: z.string().optional(),
                  lat: z.number().optional(),
                  lon: z.number().optional(),
                  notes: z.string().optional(),
                  dietCheck: z.array(z.string()).optional(),
                })
                .catchall(z.any()),
            )
            .default([]),
          reasoning: z.string().optional(),
        })
        // Mirrors the activities catchall above — "Import My Plan" adds
        // day-level fields (departureReminder, dayBudget, weatherNote,
        // location, wakeUpTime, headlineExperience) this object doesn't
        // name explicitly. See server/schemas/trip.schemas.ts's matching
        // comment — this is the second of the two places that shape has
        // to be declared.
        .catchall(z.any()),
    )
    .optional(),
  notes: z.string().optional(),
  aiPlanMarkdown: z.string().optional(),
  isDraft: z.boolean().optional(),
  syncStatus: z.enum(["synced", "pending", "conflict"]).optional(),
  costBreakdown: z.record(z.string(), z.any()).optional(), // Store flexible JSON cost data
  shareId: z.string().optional(),
  isPublic: z.boolean().optional(),
  expenses: z
    .array(
      z.object({
        id: z.string(),
        amount: z.number(),
        currency: z.string(),
        category: z.enum(["Accommodation", "Food", "Transport", "Activities", "Shopping", "Other"]),
        description: z.string().default(""),
        date: z.coerce.date(),
      }),
    )
    .optional(),
});
export type InsertTrip = z.infer<typeof insertTripSchema>;
export type Trip = ITrip;

export interface IJournalEntry extends Document {
  id: string;
  userId: string;
  tripId?: mongoose.Types.ObjectId;
  title: string;
  content: string;
  photos?: string[];
  location?: string;
  latitude?: number;
  longitude?: number;
  dayIndex?: number; // Auto-contextualized day of trip
  contextConfidence?: string;
  contextReasoning?: string;
  isRecap?: boolean; // Fix 15: AI Journey Recap Cards
  recapMeta?: {
    title: string;
    highlights: string[];
    memorableMoment?: string;
    travelTip?: string;
    awards?: Array<{ title: string; icon: string; description: string }>;
    visualVibe?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const journalEntrySchema = new Schema<IJournalEntry>(
  {
    userId: { type: String, required: true, ref: "User", index: true },
    tripId: { type: Schema.Types.ObjectId, ref: "Trip", index: true },
    title: { type: String, required: true },
    content: { type: String, required: true },
    photos: [{ type: String }],
    location: { type: String },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
    dayIndex: { type: Number, min: 0 },
    contextConfidence: { type: String },
    contextReasoning: { type: String },
    isRecap: { type: Boolean, default: false },
    recapMeta: { type: Schema.Types.Mixed },
  },
  {
    timestamps: true,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

journalEntrySchema.index({ userId: 1, createdAt: -1 });

export const JournalEntryModel: Model<IJournalEntry> = mongoose.model<IJournalEntry>(
  "JournalEntry",
  journalEntrySchema,
);

export const insertJournalEntrySchema = z.object({
  userId: z.string().min(1),
  tripId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, "Invalid tripId")
    .optional(),
  title: z.string().min(1),
  content: z.string().min(1),
  photos: z.array(z.string()).optional(),
  location: z.string().optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  dayIndex: z.number().int().min(0).optional(),
});
export type InsertJournalEntry = z.infer<typeof insertJournalEntrySchema>;
export type JournalEntry = IJournalEntry;

export interface IPackingListItem {
  name: string;
  quantity: number;
  packed: boolean;
  category?: string;
  is_mandatory?: boolean;
  weatherDriven?: boolean;
  activityDriven?: boolean;
  notes?: string;
}

export interface IPackingListTemplate extends Document {
  userId: string;
  name: string;
  category?: string;
  items: IPackingListItem[];
  createdAt: Date;
  updatedAt: Date;
}

export interface IPackingList extends Document {
  userId: string;
  tripId?: mongoose.Types.ObjectId;
  name: string;

  season?: string;
  items: IPackingListItem[];
  isTemplate?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const packingListItemSchema = new Schema<IPackingListItem>({
  name: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1, default: 1 },
  packed: { type: Boolean, required: true, default: false },
  category: { type: String },
  is_mandatory: { type: Boolean, default: false },
  // Set by the AI packing agent (weatherDriven/activityDriven drive the
  // "Weather"/"Activity" stamp badges in SortablePackingItem.tsx) -- were
  // declared on IPackingListItem but never actually in this Mongoose
  // schema, so they rendered correctly in the same session an AI list was
  // generated (still in memory) and silently vanished on every reload
  // after Save, since Mongoose strips unrecognized fields on write.
  weatherDriven: { type: Boolean, default: false },
  activityDriven: { type: Boolean, default: false },
  notes: { type: String },
});

export const packingListSchema = new Schema<IPackingList>(
  {
    userId: { type: String, required: true, ref: "User", index: true },
    tripId: { type: Schema.Types.ObjectId, ref: "Trip", index: true },
    name: { type: String, required: true },
    season: { type: String },
    items: [packingListItemSchema],
    isTemplate: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

packingListSchema.index({ userId: 1, name: 1 }, { unique: false });
packingListSchema.index({ userId: 1, createdAt: -1 });

export const packingListTemplateSchema = new Schema<IPackingListTemplate>(
  {
    userId: { type: String, required: true, ref: "User", index: true },
    name: { type: String, required: true },
    category: { type: String },
    items: [packingListItemSchema],
  },
  {
    timestamps: true,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

packingListTemplateSchema.index({ userId: 1, name: 1 }, { unique: false });

export const PackingListModel: Model<IPackingList> = mongoose.model<IPackingList>(
  "PackingList",
  packingListSchema,
);

export const PackingListTemplateModel: Model<IPackingListTemplate> =
  mongoose.model<IPackingListTemplate>("PackingListTemplate", packingListTemplateSchema);

export const insertPackingListSchema = z.object({
  userId: z.string().min(1),
  tripId: z
    .string()
    .regex(/^[a-f\d]{24}$/i, "Invalid tripId")
    .optional(),
  name: z.string().min(1),
  season: z.string().optional(),
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        _id: z.string().optional(),
        name: z.string().min(1),
        quantity: z.coerce.number().int().min(1).default(1),
        packed: z.coerce.boolean().default(false),
        category: z.string().optional(),
        is_mandatory: z.boolean().optional(),
        weatherDriven: z.boolean().optional(),
        activityDriven: z.boolean().optional(),
        notes: z.string().optional(),
      }),
    )
    .default([]),
});
export type InsertPackingList = z.infer<typeof insertPackingListSchema>;
export type PackingList = IPackingList;

export interface IAtlasConversation extends Document {
  tripId: string;
  userId: string;
  messages: Array<{
    role: "system" | "user" | "assistant" | "model" | "tool";
    content?: string;
    tool_calls?: unknown[];
    tool_call_id?: string;
    name?: string;
    toolsUsed?: string[];
    timestamp?: Date;
  }>;
  summary?: string;
  summaryThrough?: Date;
  metadata?: {
    totalToolCalls?: number;
    toolsUsed?: string[];
    lastConfidence?: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

const atlasConversationSchema = new Schema<IAtlasConversation>(
  {
    tripId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    messages: [
      {
        role: { type: String, enum: ["user", "assistant", "tool", "system"], required: true },
        content: { type: String },
        tool_calls: { type: Schema.Types.Mixed },
        tool_call_id: { type: String },
        name: { type: String },
        toolsUsed: [{ type: String }],
        timestamp: { type: Date, default: Date.now },
      },
    ],
    summary: { type: String },
    summaryThrough: { type: Date },
    metadata: {
      totalToolCalls: { type: Number, default: 0 },
      toolsUsed: [{ type: String }],
      lastConfidence: { type: Number },
    },
  },
  {
    timestamps: true,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

atlasConversationSchema.index({ tripId: 1, userId: 1 }, { unique: true });

export const AtlasConversationModel: Model<IAtlasConversation> = mongoose.model<IAtlasConversation>(
  "AtlasConversation",
  atlasConversationSchema,
);

export interface ICrowdDensity extends Document {
  latitude: number;
  longitude: number;
  density: number; // 1-10
  timestamp: Date;
  placeId?: string;
  source: "user-report" | "external-api";
}

const crowdDensitySchema = new Schema<ICrowdDensity>(
  {
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    density: { type: Number, required: true, min: 1, max: 10 },
    timestamp: { type: Date, default: Date.now },
    placeId: { type: String },
    source: { type: String, enum: ["user-report", "external-api"], default: "user-report" },
  },
  {
    timestamps: false,
    toJSON: baseToJSON,
    versionKey: false,
  },
);

crowdDensitySchema.index({ latitude: 1, longitude: 1 });
crowdDensitySchema.index({ timestamp: 1 }, { expireAfterSeconds: 86400 * 7 }); // Keep for 7 days

export const CrowdDensityModel: Model<ICrowdDensity> = mongoose.model<ICrowdDensity>(
  "CrowdDensity",
  crowdDensitySchema,
);

export const insertCrowdDensitySchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  density: z.number().min(1).max(10),
  placeId: z.string().optional(),
});

// "Import My Plan" (parseSchedule) result cache — keyed on a hash of
// (sanitized schedule text + group size + budget bracket), so a near-
// identical resubmission (or two people pasting the same well-known
// itinerary) skips the AI call entirely. TTL'd the same way
// CrowdDensityModel is just above — a stale 2-week-old parse being
// served today matters far less than the AI cost saved, but it
// shouldn't live forever either.
export interface IImportPlanCache extends Document {
  hash: string;
  structuredJson: Record<string, unknown>;
  createdAt: Date;
}

const importPlanCacheSchema = new Schema<IImportPlanCache>(
  {
    hash: { type: String, required: true, unique: true, index: true },
    structuredJson: { type: Schema.Types.Mixed, required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: baseToJSON,
    versionKey: false,
  },
);

importPlanCacheSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 * 7 }); // 7 days

export const ImportPlanCacheModel: Model<IImportPlanCache> = mongoose.model<IImportPlanCache>(
  "ImportPlanCache",
  importPlanCacheSchema,
);

// Cost-monitoring log for "Import My Plan" — one row per request,
// cache hits included (duration/tokens will just read near-zero/absent
// for those, which is itself useful signal for how often the cache is
// actually paying for itself). tokensUsed is only ever populated for
// the OpenAI fallback path, where the SDK response carries it directly;
// Gemini/NVIDIA's raw fetch calls in this codebase don't currently
// extract usage metadata, and reporting a fabricated number would be
// worse than reporting none.
export interface IImportPlanRequestLog extends Document {
  userId: string;
  tokensUsed?: number;
  cacheHit: boolean;
  durationMs: number;
  // Named aiModel, not model — Mongoose's Document type already reserves
  // `model` for its own `doc.model()` method; declaring a same-named
  // field breaks the interface's extends Document.
  aiModel: string;
  createdAt: Date;
}

const importPlanRequestLogSchema = new Schema<IImportPlanRequestLog>(
  {
    userId: { type: String, required: true, index: true },
    tokensUsed: { type: Number },
    cacheHit: { type: Boolean, required: true },
    durationMs: { type: Number, required: true },
    aiModel: { type: String, required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: baseToJSON,
    versionKey: false,
  },
);

importPlanRequestLogSchema.index({ userId: 1, createdAt: -1 });
// Unlike ImportPlanCacheModel, this had no expiry at all — cost-monitoring
// rows would accumulate forever. 90 days keeps enough history for real
// cost-trend analysis without growing unbounded.
importPlanRequestLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 * 90 });

export const ImportPlanRequestLogModel: Model<IImportPlanRequestLog> =
  mongoose.model<IImportPlanRequestLog>("ImportPlanRequestLog", importPlanRequestLogSchema);

export interface IFeedback extends Document {
  type: string;
  category: string;
  subject: string;
  description: string;
  email: string;
  userId?: string;
  // Set when submitted from the post-trip "how was your trip" flow
  // (scheduler.ts's post-trip reminder links to /app/feedback?tripId=...)
  // — lets a real trip experience be told apart from a generic bug/
  // feature report without a separate collection.
  tripId?: string;
  status: string;
  attachments?: string[];
  agentReviewed: boolean;
  agentReviewedAt?: Date;
  agentPlan?: string;
}

const feedbackSchema = new Schema<IFeedback>(
  {
    type: { type: String, required: true },
    category: { type: String, required: true },
    subject: { type: String, required: true },
    description: { type: String, required: true },
    email: { type: String, required: true },
    // Indexed — the account-deletion cascade does FeedbackModel.deleteMany
    // ({ userId }), which was a full collection scan without this.
    userId: { type: String, index: true },
    tripId: { type: String },
    status: { type: String, default: "open" },
    attachments: { type: [String], default: undefined },
    // Set by the automated feedback-triage routine once it has investigated
    // and reproduced the issue — agentPlan holds its proposed fix, not an
    // applied change. A human still decides whether to act on it.
    agentReviewed: { type: Boolean, default: false, index: true },
    agentReviewedAt: { type: Date },
    agentPlan: { type: String },
  },
  { timestamps: true, toJSON: baseToJSON, versionKey: false },
);

export const FeedbackModel: Model<IFeedback> = mongoose.model<IFeedback>(
  "Feedback",
  feedbackSchema,
);

export const insertFeedbackSchema = z.object({
  type: z.string(),
  category: z.string(),
  subject: z.string(),
  description: z.string(),
  email: z.string().email(),
  tripId: z.string().optional(),
  attachments: z.array(z.string()).optional(),
});
export type InsertFeedback = z.infer<typeof insertFeedbackSchema>;
export type Feedback = IFeedback;

// Single source of truth for notification types — imported by the server
// trigger sites AND the client's mute-settings UI so the two can't drift.
export { NOTIFICATION_TYPES, type NotificationType } from "./constants";

export interface INotification extends Document {
  userId: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  tripId?: string;
  actorName?: string; // display name of whoever caused the event
  groupKey?: string; // `${type}:${tripId}` — collapses a burst into one row
  count?: number; // how many events this row represents (>=1)
  pushHeld?: boolean; // night at the destination: the phone hears in the morning
  read: boolean;
  readAt?: Date;
  expiresAt?: Date; // TTL — auto-purged, see index below
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: String, required: true, index: true },
    type: { type: String, required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    link: { type: String },
    tripId: { type: String },
    actorName: { type: String },
    groupKey: { type: String },
    count: { type: Number, default: 1 },
    pushHeld: { type: Boolean, index: { sparse: true } },
    read: { type: Boolean, default: false, index: true },
    readAt: { type: Date },
    expiresAt: { type: Date },
  },
  { timestamps: true, toJSON: baseToJSON, versionKey: false },
);

// The real read pattern is always { userId, read: false } (unread-count,
// the bell popover list) — a compound index makes that a covered index
// scan instead of intersecting the two individual indexes above.
notificationSchema.index({ userId: 1, read: 1 });
// Grouping lookup: find the recent un-read row for this type+trip to bump.
notificationSchema.index({ userId: 1, groupKey: 1, read: 1, createdAt: -1 });
// TTL — Mongo purges rows once expiresAt passes (notifyUser sets it +90d).
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Fire-once hook so real OS-level push notifications piggyback on every
// Notification write, from any call site (notifyTripParticipants,
// notifyUser, a direct NotificationModel.create/insertMany like the
// startup migrations use) with zero changes to any of them. `shared/` has
// no business importing server code, so this is a plain registry instead
// of an import: server/push.ts registers itself here once at boot.
type NotificationHook = (doc: INotification) => void;
const notificationHooks: NotificationHook[] = [];
export function onNotificationCreated(fn: NotificationHook) {
  notificationHooks.push(fn);
}
notificationSchema.post("save", function (doc) {
  notificationHooks.forEach((fn) => fn(doc));
});
notificationSchema.post("insertMany", function (docs: unknown) {
  // Mongoose types this argument as the model; it is the saved documents.
  for (const doc of docs as INotification[]) notificationHooks.forEach((fn) => fn(doc));
});

export const NotificationModel: Model<INotification> = mongoose.model<INotification>(
  "Notification",
  notificationSchema,
);
export type Notification = INotification;

// One row per browser/device subscription (a user can have several — phone,
// laptop, a second browser). `endpoint` is globally unique per the Push API
// spec, so it doubles as the natural dedupe key on re-subscribe.
export interface IPushSubscription extends Document {
  userId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  createdAt: Date;
}
const pushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    userId: { type: String, required: true, index: true },
    endpoint: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: baseToJSON, versionKey: false },
);
export const PushSubscriptionModel: Model<IPushSubscription> = mongoose.model<IPushSubscription>(
  "PushSubscription",
  pushSubscriptionSchema,
);

// Custom map pins — previously localStorage-only (client/src/components/
// OfflineMaps.tsx), meaning a signed-in user's saved pins didn't sync
// across devices/browsers and were lost on clearing site data or in a
// private window. Backed by the DB now so they persist per-account.
export interface IMapPin extends Document {
  userId: string;
  lat: number;
  lng: number;
  name: string;
  note?: string;
  color: string;
  createdAt: Date;
  updatedAt: Date;
}

const mapPinSchema = new Schema<IMapPin>(
  {
    userId: { type: String, required: true, ref: "User", index: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    name: { type: String, required: true },
    note: { type: String },
    color: { type: String, required: true },
  },
  { timestamps: true, toJSON: baseToJSON, versionKey: false },
);

mapPinSchema.index({ userId: 1, createdAt: -1 });

export const MapPinModel: Model<IMapPin> = mongoose.model<IMapPin>("MapPin", mapPinSchema);
export type MapPin = IMapPin;

// One-off, run-once-ever server-startup tasks (see server/migrations.ts) —
// a data backfill or a one-time user announcement, gated so a redeploy or
// a spin-down/wake cycle never re-runs one. Deliberately not admin-secret-
// gated like the feedback-triage endpoints: this only ever runs from the
// server's own boot sequence, never from an inbound HTTP request.
export interface IMigration extends Document {
  key: string;
  runAt: Date;
}
const migrationSchema = new Schema<IMigration>({
  key: { type: String, required: true, unique: true },
  runAt: { type: Date, default: Date.now },
});
export const MigrationModel: Model<IMigration> = mongoose.model<IMigration>(
  "Migration",
  migrationSchema,
);

// Instrumentation for a real, live-reported problem: AiUtilitiesService.ts's
// primary AI itinerary pipeline (DraftingAgent + FormattingAgent's
// self-correction step) can silently fall through to a much simpler
// fallback generator on schema-validation failure, and until now that only
// ever hit a console.warn -- gone on the next Render restart, with no way
// to answer "how often does this actually happen in production" before
// attempting a fix. This is the durable signal that answers that question.
// Deliberately excludes the OTHER, benign fallback trigger (destination
// failed basic validation, e.g. gibberish input) -- that's expected
// behavior, not a pipeline failure, and mixing the two would make the real
// failure rate unreadable.
export interface IAiFallbackEvent extends Document {
  destination: string;
  reason: string;
  userId?: string;
  createdAt: Date;
}
const aiFallbackEventSchema = new Schema<IAiFallbackEvent>({
  destination: { type: String, required: true },
  reason: { type: String, required: true },
  userId: { type: String },
  createdAt: { type: Date, default: Date.now, expires: 60 * 24 * 60 * 60 }, // 60-day TTL
});
export const AiFallbackEventModel: Model<IAiFallbackEvent> = mongoose.model<IAiFallbackEvent>(
  "AiFallbackEvent",
  aiFallbackEventSchema,
);

export async function connectMongo(uri: string) {
  if (mongoose.connection.readyState === 1) return;

  const dbName = process.env.MONGODB_DB_NAME || "tripmate";

  // Fail closed: in non-production environments, refuse to connect to the
  // production database name "tripmate" to prevent accidental reads/writes
  // to prod from local/dev/preview servers.
  if (process.env.NODE_ENV !== "production" && dbName === "tripmate") {
    throw new Error(
      `CRITICAL: MONGODB_DB_NAME cannot be "tripmate" in ${process.env.NODE_ENV} environment. ` +
        `Set MONGODB_DB_NAME to an explicit non-production name (e.g. tripmate_dev, tripmate_test).`,
    );
  }

  await mongoose.connect(uri, {
    dbName,
    serverSelectionTimeoutMS: 5000, // 5 seconds timeout
    connectTimeoutMS: 10000,
  });
}
