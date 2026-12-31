import { hasLeft, rememberHere } from "../services/leftTrip";
import { checkableTips } from "../utils/ticketNames";
import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { asyncHandler } from "../middleware/asyncHandler";
import {
  TripModel,
  AtlasConversationModel,
  ImportPlanCacheModel,
  ImportPlanRequestLogModel,
  JournalEntryModel,
  PackingListModel,
  UserModel,
} from "@shared/schema";
import { issueSession, setAuthCookie } from "./auth.controller";
import { AiUtilitiesService } from "../AiUtilitiesService";
import { notifyTripParticipants, tellGroupAboutMember } from "../notifications";
import {
  fullTripReadFilter,
  shouldSanitizeTripForUser,
  sanitizeTripForGuest,
  attachMyVoteToTrip,
  citiesForGuest,
} from "../utils/tripSanitizer";

import { AppError, BadRequestError, ConflictError, NotFoundError, ForbiddenError } from "../errors";
import { socketService } from "../services/SocketService";
import { tidyImportedPlan } from "../services/importedPlan";
import {
  geocode,
  getCostInputs,
  nominatimSearch,
  refreshTransitEstimate,
} from "../services/transitEstimate";
import { googleFetch, type QuotaUser } from "../services/billedQuota";
import { findPhoto } from "../services/tripPhoto";
import { handPicked } from "@shared/handPicked";
import { dietNeeds, dietNote, keepDietMarks } from "@shared/dietCheck";
import { settleVoting, votingDue } from "../services/voting";
import { countTripEvent } from "../services/dailyCounts";
import { requireConsent } from "../utils/consent";
import { inReach } from "@shared/realPlaces";
import { whenClosed } from "../services/untilCancelled";
import { hearStages, stageStream } from "../services/draftStages";
import { planPlaces } from "../services/planPlaces";
import { config } from "../config";
import { insertTripSchema, placesSchema } from "@shared/schema";
import { cityToday, hasCities, placeOn, type Place } from "@shared/places";
import { nanoid } from "nanoid";

// AI-generated itineraries (planTrip pipeline) never assign an activity id —
// only the separate "Import My Plan" text parser does. Without an id, edit/
// delete requests hit PUT/DELETE /itinerary/activity/undefined and 404.
// Stamp one on every activity missing one before persisting.
function ensureActivityIds(itinerary: any): any {
  if (!Array.isArray(itinerary)) return itinerary;
  for (const day of itinerary) {
    if (!Array.isArray(day?.activities)) continue;
    for (const activity of day.activities) {
      if (activity && !activity.id) activity.id = nanoid();
    }
  }
  return itinerary;
}

// Every write path that touches a day inside itinerary.controller.ts
// (addActivity, updateActivity, deleteActivity, toggleVote) matches a day
// by a `dayIndex` FIELD, expected to equal that day's real array
// position — getTrip already self-heals this on READ for any trip that
// predates this field or was built by a path that only ever set the
// 1-based `day` field, but that only covers a trip AFTER it's been
// fetched at least once. Live-confirmed the gap: create a trip, then
// immediately POST an activity add before ever GETing the trip (exactly
// what an Atlas tool call can do right after trip creation) — same
// phantom-day bug the self-heal was built to close, just reached from
// the write side instead of the read side. Stamping it correctly at
// creation time, the same place ensureActivityIds already runs, closes
// the gap at the source instead of only patching it on next read.
function ensureDayIndexes(itinerary: any): any {
  if (!Array.isArray(itinerary)) return itinerary;
  itinerary.forEach((day: any, idx: number) => {
    if (day) day.dayIndex = idx;
  });
  return itinerary;
}

/** New cities get an id; the first has no journey before it. */
export const withIds = (sent: (Omit<Place, "id"> & { id?: string })[]): Place[] =>
  sent.map(({ fare, id, name, days }, i) => ({
    id: id || nanoid(8),
    name,
    days,
    ...(i && fare !== undefined ? { fare } : {}),
  }));

export const lastDay = (start: unknown, days: number) =>
  new Date(new Date(start as any).getTime() + (days - 1) * 86_400_000);

export const createTrip = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  if (!userId) {
    console.error("[CreateTrip] Unauthorized attempt - req.user:", !!req.user);
    throw new ForbiddenError("Authentication required to save trips");
  }

  const tripData = insertTripSchema.parse({
    ...req.body,
    userId,
  });
  if (tripData.places) {
    const cities = withIds(tripData.places);
    tripData.destination = cities[0].name;
    tripData.days = cities.reduce((n, p) => n + p.days, 0);
    tripData.places = cities.length > 1 ? cities : undefined;
    if (tripData.startDate) tripData.endDate = lastDay(tripData.startDate, tripData.days);
  }
  if (tripData.itinerary) {
    ensureActivityIds(tripData.itinerary);
    ensureDayIndexes(tripData.itinerary);
  }

  const savedTrip = await TripModel.create(tripData);
  countTripEvent("created", savedTrip.id, String(userId));

  // Background Image Fetch
  setImmediate(() => fetchImageForTrip(savedTrip.id, savedTrip.destination, 0, req.user as any));
  // Background coordinate backfill for AI-generated/imported activities
  // that never got geocoded — see backfillActivityCoords for why.
  setImmediate(() => backfillActivityCoords(savedTrip.id, savedTrip.destination));
  if (savedTrip.origin) setImmediate(() => refreshTransitEstimate(savedTrip.id));

  res.status(201).json(savedTrip);
});

// Performance-audit finding: this had no limit at all -- a user with
// hundreds of trips got every one of them back on every page load, unlike
// notifications.controller.ts's own list endpoint which already paginates.
// Capped rather than switching to full cursor pagination: every client
// consumer (TripDetail.tsx, TripPlanner.tsx, TripsHistory.tsx) expects a
// plain array response today, and none has a "load more"/infinite-scroll
// UI to page through a cursor-shaped response yet -- that's real UI work,
// not a backend-only fix. This stops genuinely unbounded growth (the actual
// risk named in the audit) without a breaking response-shape change; worth
// revisiting with real pagination + UI if any real user's trip count ever
// approaches this.
const MAX_TRIPS_RETURNED = 200;

export function stripOwnerInviteFields(doc: any, viewerUserId?: string) {
  const plain = typeof doc?.toJSON === "function" ? doc.toJSON() : { ...doc };
  if (String(plain.userId) !== String(viewerUserId || "")) {
    delete plain.inviteToken;
    delete plain.inviteEnabled;
    delete plain.inviteExpiresAt;
  }
  return plain;
}

export const getTrips = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  const query = TripModel.find({
    $or: [{ userId }, { "collaborators.userId": userId }],
  })
    .sort({ createdAt: -1 })
    .limit(MAX_TRIPS_RETURNED);
  // ?light=true (pickers, packing page): summary fields only, not every
  // trip's itinerary, expenses and AI plan text.
  if (req.query.light === "true") {
    query.select(
      "userId origin destination places imageUrl imageCaption imageCredit currency budget days groupSize travelStyle status startDate endDate collaborators createdAt updatedAt",
    );
  }
  const trips = await query;
  const isRoomGuest = Boolean((req.user as any)?.isRoomGuest);
  const out = trips.map((t: any) =>
    shouldSanitizeTripForUser(t, userId ? String(userId) : undefined, isRoomGuest)
      ? sanitizeTripForGuest(t, userId ? String(userId) : undefined)
      : attachMyVoteToTrip(
          stripOwnerInviteFields(t, userId ? String(userId) : undefined),
          userId ? String(userId) : undefined,
        ),
  );
  res.json(out);
});

export const getTrip = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  const find = () =>
    TripModel.findOne({
      _id: req.params.id,
      $or: [{ userId }, { "collaborators.userId": userId }],
    });
  let trip = await find();
  // Whoever looks first after the deadline sees the result, asleep or not at the time.
  if (trip && votingDue(trip)) {
    await settleVoting(String(trip.id));
    trip = await find();
  }
  if (!trip) throw new NotFoundError("Trip not found");

  // Snapshot for the compare-and-set below (toObject deep-copies).
  const storedItinerary = trip.toObject().itinerary;

  // Self-heal trips saved before activity ids were stamped at creation.
  let missingIds = false;
  for (const day of trip.itinerary || []) {
    for (const activity of day.activities || []) {
      if (activity && !activity.id) {
        activity.id = nanoid();
        missingIds = true;
      }
    }
  }

  // Self-heal trips whose itinerary days never got a `dayIndex` field —
  // live-reported and confirmed: every client mutation (addActivity,
  // updateActivity, deleteActivity, toggleVote in itinerary.controller.ts)
  // sends `dayIndex` as the 0-based array POSITION (ItineraryManager.tsx's
  // own `.map((day, dayIdx) => ...)`), but those controllers all match
  // against a `dayIndex` FIELD stored on the day sub-document itself. A
  // trip whose days only ever got a `day` field (1-based, set by
  // AiUtilitiesService's planTrip/generateFallbackTrip, and likely most
  // pre-existing trips) has no such field to match — addActivity's fast
  // path silently misses, falls through to its "day doesn't exist yet"
  // branch, and PUSHES A WHOLE NEW PHANTOM DAY instead of adding to the
  // one the user actually clicked on. No error surfaces; the user just
  // sees "Activity added" and the activity is gone from where they
  // expected it. dayIndex must always equal array position by
  // construction (every write path assumes this), so it's always safe to
  // force-sync it here, not just fill in when missing.
  let dayIndexFixed = false;
  (trip.itinerary || []).forEach((day: any, idx: number) => {
    if (day && day.dayIndex !== idx) {
      day.dayIndex = idx;
      dayIndexFixed = true;
    }
  });
  // Compare-and-set, not trip.save(): saving the whole document could undo
  // an itinerary edit that landed after this read. If the itinerary changed
  // meanwhile the write simply misses and the next read heals it.
  if (missingIds || dayIndexFixed) {
    await TripModel.updateOne(
      // $eq: a bare array here gets cast to $in, matching any one equal day.
      { _id: trip._id, itinerary: { $eq: storedItinerary } },
      { $set: { itinerary: trip.itinerary } },
    );
  }

  // Backfill coordinates for trips created before backfillActivityCoords
  // existed (or whose itinerary was generated before this activity had
  // any coords to begin with) — same self-heal-on-read pattern as the
  // missing-id fix above. Re-arms whenever the itinerary has grown since
  // the last attempt (see coordsBackfillActivityCount's comment in
  // shared/schema.ts) so an activity added after the trip's first view —
  // e.g. by Atlas's modify_itinerary, whose own inline geocode attempt is
  // best-effort — still gets a real chance instead of being permanently
  // stuck with no map pin.
  const totalActivityCount = (trip.itinerary || []).reduce(
    (n: number, day: any) => n + (day?.activities?.length || 0),
    0,
  );
  if ((trip.coordsBackfillActivityCount || 0) < totalActivityCount) {
    const hasMissingCoords = (trip.itinerary || []).some((day: any) =>
      (day.activities || []).some(
        (act: any) => act && (act.lat == null || act.lon == null) && (act.location || act.title),
      ),
    );
    if (hasMissingCoords) {
      // Atomic claim so concurrent views of the same trip (multiple
      // tabs, a fast refresh) can't both kick off a duplicate job.
      const claimed = await TripModel.updateOne(
        { _id: trip.id, coordsBackfillActivityCount: { $lt: totalActivityCount } },
        {
          $set: {
            coordsBackfillActivityCount: totalActivityCount,
            coordsBackfillAttempted: true,
          },
        },
        // Bookkeeping, not a trip edit: don't change updatedAt.
        { timestamps: false },
      );
      if (claimed.modifiedCount > 0) {
        setImmediate(() => backfillActivityCoords(String(trip.id), trip.destination));
      }
    } else {
      // Nothing missing right now — still record the count so a later
      // activity addition is what re-arms this, not every single read.
      await TripModel.updateOne(
        { _id: trip.id },
        { $set: { coordsBackfillActivityCount: totalActivityCount } },
        { timestamps: false },
      ).catch(() => {});
    }
  }

  // Trips saved before the getting-there estimate existed, or whose route
  // changed since (updateTrip clears it).
  if (trip.origin && trip.transitEstimate === undefined) {
    setImmediate(() => refreshTransitEstimate(String(trip.id)));
  }

  // First name only, the same thing the invite page shows before joining.
  const organiser =
    String(trip.userId) === String(userId)
      ? null
      : await UserModel.findById(trip.userId).select("firstName").lean();
  const organiserName = organiser?.firstName?.trim().split(/\s+/)[0].slice(0, 24);
  const named = organiserName ? { organiserName } : {};

  const isRoomGuest = Boolean((req.user as any)?.isRoomGuest);
  if (shouldSanitizeTripForUser(trip, userId ? String(userId) : undefined, isRoomGuest)) {
    res.json({ ...sanitizeTripForGuest(trip, userId ? String(userId) : undefined), ...named });
    return;
  }

  res.json({
    ...attachMyVoteToTrip(
      stripOwnerInviteFields(trip, userId ? String(userId) : undefined),
      userId ? String(userId) : undefined,
    ),
    ...named,
  });
});

// Trip fields an owner/editor is allowed to change through this route.
// Deliberately excludes userId (ownership), collaborators, shareId, and
// isPublic — those have their own owner-only endpoints (addCollaborator,
// removeCollaborator, shareTrip) and must not be settable by passing raw
// req.body through here, which previously let any editor collaborator
// reassign trip ownership to themselves or wipe out the collaborator list.
const UPDATABLE_TRIP_FIELDS = new Set([
  "origin",
  "destination",
  "currency",
  "budget",
  "days",
  "groupSize",
  "travelStyle",
  "travelStyles",
  "transportMode",
  "isInternational",
  "cuisinePreferences",
  "dietaryPreferences",
  "status",
  "startDate",
  "endDate",
  "notes",
  "aiPlanMarkdown",
  "isDraft",
  "syncStatus",
  "costBreakdown",
  "transitEstimate",
]);

// Changing any of these makes the stored getting-there estimate wrong.
const COST_INPUTS = ["destination", "days", "groupSize", "currency"];
const TRANSIT_INPUTS = [
  "origin",
  "destination",
  "currency",
  "groupSize",
  "transportMode",
  "isInternational",
];

export const updateTrip = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  // itinerary/expenses were removed from UPDATABLE_TRIP_FIELDS (see comment
  // above) — this route no longer touches either, so ensureActivityIds
  // on req.body.itinerary would be a no-op that misleadingly implied
  // otherwise. Use the dedicated /itinerary/* and /expenses/* endpoints,
  // which apply their own atomic-op/CAS concurrency protection.
  const updates = Object.fromEntries(
    Object.entries(req.body ?? {}).filter(([key]) => UPDATABLE_TRIP_FIELDS.has(key)),
  );
  const canEdit = {
    _id: req.params.id,
    $or: [{ userId }, { collaborators: { $elemMatch: { userId, role: "editor" } } }],
  };
  // Edit forms resend unchanged fields; only a real change clears the estimate.
  // A removed estimate (0) stays removed unless the route itself changes: the
  // traveler has likely logged real tickets and a group-size edit shouldn't
  // bring the guess back. (0 from "same city" etc. behaves the same way.)
  let routeChanged = false;
  let startDateChanged = false;
  if ("startDate" in updates) {
    const prev: any = await TripModel.findOne(canEdit, "startDate").lean();
    const toDay = (v: unknown) => (v ? new Date(v as any).toISOString().slice(0, 10) : "");
    startDateChanged = !!prev && toDay(prev.startDate) !== toDay(updates.startDate);
  }
  const before: any = await TripModel.findOne(
    canEdit,
    "startDate endDate days destination places budget groupSize currency",
  )
    .lean()
    .catch(() => null);
  // Several cities: what's in each day hangs on them, so they change in one place only.
  const cities = before && hasCities(before);
  if (cities) {
    if (
      ("destination" in updates && updates.destination !== before.destination) ||
      ("days" in updates && Number(updates.days) !== before.days)
    )
      throw new ConflictError("This trip has several cities. Change them under Cities.");
    delete updates.endDate;
    const start = "startDate" in updates ? updates.startDate : before.startDate;
    updates.endDate = start ? lastDay(start, before.days) : null;
  }
  // A fare is for this many people, in this money.
  const faresStale =
    cities &&
    before.places.some((p: Place) => p.fare !== undefined) &&
    (("groupSize" in updates && Number(updates.groupSize) !== before.groupSize) ||
      ("currency" in updates && updates.currency !== before.currency));
  const plain = (v: unknown) =>
    v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim();
  // Another destination needs another photo.
  let placeChanged = false;
  if ("destination" in updates) {
    const prev: any = await TripModel.findOne(canEdit, "destination").lean();
    placeChanged = !!prev && prev.destination.trim() !== String(updates.destination).trim();
  }
  if (!("transitEstimate" in updates) && TRANSIT_INPUTS.some((f) => f in updates)) {
    const before: any = await TripModel.findOne(
      canEdit,
      [...TRANSIT_INPUTS, "transitEstimate"].join(" "),
    ).lean();
    const norm = (f: string, v: unknown) =>
      f === "isInternational"
        ? !!v
        : f === "currency"
          ? String(v ?? "INR").toUpperCase()
          : String(v ?? "").trim();
    const changed = (f: string) => f in updates && norm(f, updates[f]) !== norm(f, before?.[f]);
    routeChanged =
      !!before &&
      (changed("origin") ||
        changed("destination") ||
        (before.transitEstimate !== 0 && TRANSIT_INPUTS.some(changed)));
  }
  // Costs worked out for 2 people and 3 days say nothing about 8 people.
  let costsStale = false;
  if (!("costBreakdown" in updates) && COST_INPUTS.some((f) => f in updates)) {
    const prev: any = await TripModel.findOne(canEdit, COST_INPUTS.join(" ")).lean();
    const same = (v: unknown) => String(v ?? "").trim();
    costsStale =
      !!prev && COST_INPUTS.some((f) => f in updates && same(updates[f]) !== same(prev[f]));
  }
  // Cities added since we looked would no longer match these days.
  const settled = cities
    ? { ...canEdit, days: before.days, "places.1": { $exists: true } }
    : "destination" in updates || "days" in updates
      ? { ...canEdit, "places.1": { $exists: false } }
      : canEdit;
  const trip = await TripModel.findOneAndUpdate(
    settled,
    {
      $set: {
        ...updates,
        // New dates, new countdown: reminders already sent for the old start
        // date would otherwise block every reminder for the new one.
        ...(startDateChanged ? { remindersSent: [] } : {}),
      },
      ...(routeChanged || placeChanged || costsStale || faresStale
        ? {
            $unset: {
              ...(routeChanged ? { transitEstimate: "" } : {}),
              ...(costsStale ? { costBreakdown: "" } : {}),
              ...(faresStale ? { "places.$[].fare": "" } : {}),
              ...(placeChanged ? { imageUrl: "", imageCaption: "", imageCredit: "" } : {}),
            },
          }
        : {}),
    },
    { returnDocument: "after", runValidators: true },
  );
  if (!trip && settled !== canEdit && (await TripModel.exists(canEdit)))
    throw new ConflictError("The cities on this trip just changed. Look again before you save.");
  if (!trip) throw new ForbiddenError("Trip not found or insufficient permissions");
  if (placeChanged) {
    setImmediate(() => fetchImageForTrip(String(trip.id), trip.destination, 0, req.user as any));
  }
  if (trip.origin && trip.transitEstimate === undefined) {
    setImmediate(() => refreshTransitEstimate(String(trip.id)));
  }

  socketService.broadcastMutation(
    (trip as any)._id.toString(),
    { type: "trip-updated", data: trip },
    String(userId),
  );

  // Only what matters to their planning, and only if it's really different:
  // the edit form sends every field back, changed or not.
  const news = [
    ["dates", ["startDate", "endDate", "days"]],
    ["destination", ["destination"]],
    ["budget", ["budget"]],
  ]
    .filter(([, fields]) =>
      (fields as string[]).some((f) => f in updates && plain(before?.[f]) !== plain(trip.get(f))),
    )
    .map(([name]) => name as string);
  if (news.length) {
    const tid = (trip as any)._id.toString();
    await notifyTripParticipants(trip, String(userId), {
      type: "trip-updated",
      title: "Trip details changed",
      message: `The ${news.join(" and ").replace(/ and (?=.* and )/, ", ")} changed on your trip to ${trip.destination}.`,
      link: `/app/trips/${tid}?tab=overview`,
      tripId: tid,
      groupKey: `trip-updated:${tid}`,
    });
  }

  const isRoomGuest = Boolean((req.user as any)?.isRoomGuest);
  if (shouldSanitizeTripForUser(trip, userId ? String(userId) : undefined, isRoomGuest)) {
    res.json(sanitizeTripForGuest(trip, userId ? String(userId) : undefined));
    return;
  }

  res.json(
    attachMyVoteToTrip(
      stripOwnerInviteFields(trip, userId ? String(userId) : undefined),
      userId ? String(userId) : undefined,
    ),
  );
});

export const deleteTrip = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  const result = await TripModel.deleteOne({ _id: req.params.id, userId });
  if (result.deletedCount === 0) throw new NotFoundError("Trip not found");
  // Found while wiring up per-trip Atlas chat persistence: this route
  // never cascaded anything. Once the chat thread became something a
  // real user could actually see and return to, an orphaned Mongo doc a
  // deleted trip's tripId now points at nothing would just sit there
  // forever with no way to reach it.
  await AtlasConversationModel.deleteOne({ tripId: req.params.id, userId }).catch(() => {});
  // Acceptance-review finding: this same gap was still open for
  // JournalEntryModel/PackingListModel — live-reproduced (delete a trip,
  // its packing list survives pointing at a tripId that no longer
  // exists). Both fields are optional on their schema (a season-template
  // packing list or a non-trip journal entry has no tripId at all), so
  // this only ever touches docs that were actually tied to this trip.
  await JournalEntryModel.deleteMany({ tripId: req.params.id, userId }).catch(() => {});
  // Collaborators' entries are their own memories: keep them, detached.
  await JournalEntryModel.updateMany(
    { tripId: req.params.id },
    { $unset: { tripId: 1, dayIndex: 1 } },
  ).catch(() => {});
  // A trip's packing list belongs to the trip, whoever created it.
  await PackingListModel.deleteMany({ tripId: req.params.id }).catch(() => {});
  socketService.broadcastMutation(req.params.id, { type: "trip-deleted" }, String(userId));
  res.status(204).send();
});

export const shareTrip = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  const { isPublic } = req.body;
  if (typeof isPublic !== "boolean") throw new BadRequestError("isPublic must be true or false");

  if (isPublic) {
    // Was read-then-write (findOne to check shareId, then a separate
    // findOneAndUpdate) -- two concurrent share-toggle requests (a
    // double-click, a retried request on a slow connection) could both
    // read "no shareId yet", both generate a DIFFERENT nanoid, and the
    // second write silently overwrites the first. Whoever got the first
    // response holds a link that 404s moments later. The
    // `shareId: { $exists: false }` filter makes this a proper
    // compare-and-set: only the first concurrent writer's condition
    // still matches once either one succeeds, so at most one shareId is
    // ever generated for a trip.
    await TripModel.findOneAndUpdate(
      { _id: req.params.id, userId, shareId: { $exists: false } },
      { $set: { shareId: nanoid(10) } },
    );
  }

  // Turning sharing off deletes the link, so copies already sent stop
  // working; turning it back on issues a new one (the branch above).
  const trip = await TripModel.findOneAndUpdate(
    { _id: req.params.id, userId },
    isPublic ? { $set: { isPublic } } : { $set: { isPublic }, $unset: { shareId: "" } },
    { returnDocument: "after" },
  );

  if (!trip) throw new NotFoundError("Trip not found");

  socketService.broadcastMutation(
    (trip as any)._id.toString(),
    { type: "trip-updated", data: trip },
    String(userId),
  );

  const isRoomGuest = Boolean((req.user as any)?.isRoomGuest);
  if (shouldSanitizeTripForUser(trip, userId ? String(userId) : undefined, isRoomGuest)) {
    res.json(sanitizeTripForGuest(trip, userId ? String(userId) : undefined));
    return;
  }

  res.json(
    attachMyVoteToTrip(
      stripOwnerInviteFields(trip, userId ? String(userId) : undefined),
      userId ? String(userId) : undefined,
    ),
  );
});

export const generateItinerary = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const closed = whenClosed(res);
    const stream = req.body?.stages === true ? stageStream(res) : null;
    try {
      const aiService = new AiUtilitiesService();
      const {
        origin,
        destination,
        days,
        persons,
        budget,
        currency,
        typeOfTrip,
        travelMedium,
        preferences,
        cuisinePreferences,
        dietaryPreferences,
        fresh,
        anyway,
      } = req.body;

      console.log(`[TripsController] Generating itinerary for ${destination} (${days} days)`);

      const request = {
        // Live-reported: "travel and logistics not mapped" -- origin was
        // destructured above and then never forwarded here, so the AI never
        // knew where the traveler was starting from and had no basis to
        // suggest how to actually reach the destination.
        origin,
        destination,
        days: Number(days),
        persons: Number(persons),
        budget: budget ? Number(budget) : undefined,
        currency,
        typeOfTrip,
        travelMedium,
        // `preferences` (free-text notes) was destructured above but never
        // actually forwarded here — every trip's notes field was silently
        // discarded before ever reaching the AI. Fixed alongside adding the
        // two new structured preference arrays.
        preferences,
        cuisinePreferences: Array.isArray(cuisinePreferences) ? cuisinePreferences : undefined,
        dietaryPreferences: Array.isArray(dietaryPreferences) ? dietaryPreferences : undefined,
        // "Try another draft": don't hand back the draft they just turned down.
        fresh: fresh === true,
        anyway: anyway === true,
      };
      // Only checked when it's there: the other fields have always been taken as they come.
      const cities = req.body.places ? withIds(placesSchema.parse(req.body.places)) : [];
      const several = cities.length > 1;
      if (stream) {
        stream.tell("costs");
        stream.finish(
          several
            ? await planPlaces(aiService, request, cities, closed, stream.tell)
            : await hearStages(stream.tell, () => aiService.planTrip(request, closed)),
        );
      } else {
        res.json(
          several
            ? await planPlaces(aiService, request, cities, closed)
            : await aiService.planTrip(request, closed),
        );
      }
    } catch (error) {
      if (closed.aborted) return; // cancelled, so nobody is waiting for an answer
      console.error("[TripsController] generateItinerary Error:", error);
      // Too late for an error status once stages have gone out: the missing plan says it.
      if (res.headersSent) return void res.end();
      next(error);
    }
  },
);

/** Prices for a trip that isn't drafted yet, so the form can suggest a budget. */
export const costInputs = asyncHandler(async (req: Request, res: Response) => {
  const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
  const whole = (v: unknown) => Math.min(365, Math.max(1, Math.floor(Number(v)) || 1));
  const destination = text(req.query.destination);
  if (!destination) throw new BadRequestError("Missing destination");
  const inputs = await getCostInputs({
    destination,
    origin: text(req.query.origin) || undefined,
    days: whole(req.query.days),
    people: whole(req.query.people),
    currency: text(req.query.currency).slice(0, 3) || undefined,
    mode: text(req.query.mode) || undefined,
  }).catch((err) => {
    console.warn("[costInputs] lookup failed:", (err as Error).message);
    throw new AppError("Couldn't look up prices just now", 503);
  });
  res.json(inputs);
});

export const getHacks = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const userId = req.user?._id || req.user?.id;
  const trip = await TripModel.findOne({ _id: req.params.id, userId });
  if (!trip) throw new NotFoundError("Trip not found");

  const aiService = new AiUtilitiesService();
  const tips = await aiService.getTravelHacks(cityToday(trip), trip.travelStyle);
  res.json({
    // Tickets and passes come and go, and we can't check one is still sold.
    ...checkableTips(tips),
    fetchedAt: new Date().toISOString(),
  });
});

export const getQuietPlaces = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const trip = await TripModel.findOne({ _id: req.params.id, userId });
    if (!trip) throw new NotFoundError("Trip not found");

    const aiService = new AiUtilitiesService();
    const spots = await aiService.getQuietPlaceSuggestions(cityToday(trip));
    res.json({ spots });
  },
);

export const forceUpdateImage = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const trip = await TripModel.findOne({ _id: req.params.id, userId });
    if (!trip) throw new NotFoundError("Trip not found");

    // fetchImageForTrip keeps the current photo unless it finds another.
    const previousImageUrl = trip.imageUrl;
    const randomOffset = Math.floor(Math.random() * 5);
    await fetchImageForTrip(trip.id, trip.destination, randomOffset, req.user as any);

    const updated = await TripModel.findById(trip.id);
    const imageChanged = !!updated?.imageUrl && updated.imageUrl !== previousImageUrl;
    res.json({ ...updated?.toJSON(), imageChanged });
  },
);

/** Find and save a photo for a trip. Keeps what's there if nothing better turns up. */
export async function fetchImageForTrip(
  tripId: string,
  destination: string,
  skipCount: number = 0,
  user?: QuotaUser,
) {
  try {
    if (!tripId || handPicked(destination)) return;
    const photo = await findPhoto(destination, user, { skip: skipCount });
    if (!photo) return;
    const { imageCredit, ...image } = photo;
    // The destination may have changed while we looked.
    const updated = await TripModel.findOneAndUpdate(
      { _id: tripId, destination },
      {
        $set: imageCredit ? photo : image,
        ...(imageCredit ? {} : { $unset: { imageCaption: "", imageCredit: "" } }),
      },
      { returnDocument: "after", timestamps: false },
    );
    if (updated) {
      // Nobody did this: open pages take the photo without a message about a friend.
      socketService.broadcastMutation(tripId, {
        type: "trip-updated",
        data: updated,
        silent: true,
      });
    }
  } catch (err) {
    console.error(`[fetchImageForTrip] Failed for trip ${tripId}:`, err);
  }
}

// AI-generated itineraries (planTrip pipeline / multi-agent orchestrator)
// never geocode individual activities — only a place's name/address text
// comes back, no lat/lon. "View on Map" (and the marker on the Map tab)
// has nothing to show for those, only for activities added through a place
// picker (map search, ActivityFormDialog) that already carries coordinates.
// Backfills the rest the same way fetchImageForTrip enriches the trip after
// creation: fire-and-forget in the background (a full itinerary can have
// 20-30+ activities, and Nominatim's usage policy caps the free public
// instance at ~1 req/sec — geocoding inline would make trip creation take
// tens of seconds), one broadcastMutation once done so an already-open trip
// page picks it up live instead of needing a manual refresh.
export async function backfillActivityCoords(tripId: string, destination: string) {
  try {
    if (!tripId) return;
    const trip = await TripModel.findById(tripId);
    if (!trip || !Array.isArray(trip.itinerary)) return;

    const missing: any[] = [];
    const cityOf = new Map<any, string>();
    for (const [i, day] of (trip.itinerary as any[]).entries()) {
      if (!Array.isArray(day?.activities)) continue;
      for (const act of day.activities) {
        if (act && (act.lat == null || act.lon == null) && (act.location || act.title)) {
          missing.push(act);
          cityOf.set(act, hasCities(trip) ? placeOn(trip, i).name : destination);
        }
      }
    }
    if (missing.length === 0) {
      await TripModel.updateOne(
        { _id: tripId },
        { $set: { coordsBackfillAttempted: true } },
        { timestamps: false },
      );
      return;
    }

    for (const act of missing) {
      try {
        const city = cityOf.get(act)!;
        // Remembered after the first time.
        const area = await geocode(city).catch(() => null);
        const query = `${act.location || act.title}, ${city}`;
        const res = await nominatimSearch(query);
        if (res.ok) {
          const results = await res.json();
          if (Array.isArray(results) && results.length > 0) {
            const lat = Number(results[0].lat);
            const lon = Number(results[0].lon);
            // Too far away to be the one they meant: no pin beats a wrong one.
            if (!Number.isNaN(lat) && !Number.isNaN(lon) && inReach({ lat, lon }, area)) {
              // Write just this activity's coords. Geocoding takes ~1s per
              // activity, and saving the whole itinerary read at the start
              // wiped any edit made in the meantime. Matches only if the
              // activity still exists unchanged and still has no coords.
              const match: Record<string, unknown> = {
                "a.lat": null,
                "a.title": act.title ?? null,
                "a.location": act.location ?? null,
              };
              if (act.id) match["a.id"] = act.id;
              await TripModel.updateOne(
                { _id: tripId },
                {
                  $set: {
                    "itinerary.$[d].activities.$[a].lat": lat,
                    "itinerary.$[d].activities.$[a].lon": lon,
                  },
                },
                { arrayFilters: [{ "d.activities": { $type: "array" } }, match] },
              );
            }
          }
        }
      } catch {
        // Leave this one activity without coordinates — View on Map simply
        // won't render for it, same graceful degradation as any activity
        // that never had a resolvable location. Not fatal to the batch.
      }
      // Pacing to Nominatim's 1 request/second is done by nominatimSearch.
    }

    const updated = await TripModel.findByIdAndUpdate(
      tripId,
      { $set: { coordsBackfillAttempted: true } },
      { returnDocument: "after", timestamps: false },
    );
    if (updated) socketService.broadcastMutation(tripId, { type: "trip-refreshed", data: updated });
  } catch (err) {
    console.error(`[backfillActivityCoords] Failed for trip ${tripId}:`, err);
  }
}

const CATEGORY_QUERY_TERMS: Record<string, string> = {
  hotels: "hotels",
  restaurants: "restaurants",
  "tourist-spots": "tourist attractions",
};

function mapGooglePlace(p: any, _key: string, category?: string) {
  return {
    id: p.place_id,
    name: p.name,
    address: p.formatted_address,
    rating: p.rating,
    location: p.geometry?.location
      ? { lat: p.geometry.location.lat, lng: p.geometry.location.lng }
      : undefined,
    priceLevel: p.price_level,
    category,
  };
}

async function searchGooglePlaces(query: string, key: string, user?: QuotaUser) {
  const res = await googleFetch(
    `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(query)}&key=${key}`,
    user,
  );
  if (!res) return [];
  const data = await res.json();
  return Array.isArray(data.results) ? data.results : [];
}

export const discoverPlaces = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id: tripId } = req.params;
    const userId = req.user?._id || req.user?.id;
    const { category, query } = req.body as { category?: string; query?: string };

    const trip = await TripModel.findOne({
      _id: tripId,
      $or: [{ userId }, { "collaborators.userId": userId }],
    });
    if (!trip) throw new NotFoundError("Trip not found or access denied");

    const key = config.GOOGLE_API_KEY;
    if (!key) return res.json({ places: [] });

    const term = CATEGORY_QUERY_TERMS[category || ""] || "places to visit";
    const searchQuery = query
      ? `${query} in ${trip.destination}`
      : `${term} in ${trip.destination}`;
    const results = await searchGooglePlaces(searchQuery, key, req.user as any);

    res.json({ places: results.slice(0, 20).map((p: any) => mapGooglePlace(p, key, category)) });
  },
);

export const getAiRecommendations = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id: tripId } = req.params;
    const userId = req.user?._id || req.user?.id;
    const { category } = req.body as { category?: string };

    const trip = await TripModel.findOne({
      _id: tripId,
      $or: [{ userId }, { "collaborators.userId": userId }],
    });
    if (!trip) throw new NotFoundError("Trip not found or access denied");

    const key = config.GOOGLE_API_KEY;
    if (!key) return res.json({ recommendations: [] });

    const term = CATEGORY_QUERY_TERMS[category || ""] || "places to visit";
    const searchQuery = `best ${term} in ${trip.destination} for a ${trip.travelStyle || "standard"} trip`;
    const results = await searchGooglePlaces(searchQuery, key, req.user as any);

    res.json({
      recommendations: results.slice(0, 10).map((p: any) => mapGooglePlace(p, key, category)),
    });
  },
);

export const getPublicTrip = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const { shareId } = req.params;
    // Was returning the whole document with no projection — this is a
    // genuinely PUBLIC, unauthenticated route (anyone with the link, no
    // account), and the full Trip document carries the owner's and every
    // collaborator's raw email (userId IS the email for Google-signup
    // accounts), the complete expense ledger with free-text descriptions,
    // the trip budget, and private notes. Live-confirmed all of that came
    // back in the response. A field allowlist, not a blocklist, so a
    // future field added to Trip is private-by-default on this route
    // until someone deliberately opts it in here.
    const trip = await TripModel.findOne(
      { shareId, isPublic: true },
      "destination places days startDate endDate groupSize travelStyle currency itinerary imageUrl imageCaption imageCredit",
    );
    if (!trip) throw new NotFoundError("Public trip not found");

    // A top-level field allowlist isn't enough on its own — `itinerary` is
    // a Mixed-typed subtree, so including it at all ships every key inside
    // every activity verbatim, including `userVotes` (toggleVote writes
    // `activities.$[act].userVotes.<userId>`, keyed by the literal voter's
    // user id — which IS their raw email for any Google-signup account).
    // Caught by a security-review pass on this exact fix: the projection
    // above correctly drops userId/collaborators/expenses/budget/notes,
    // but this same PII class was still reachable one level down. Strip
    // it per-activity rather than widening the top-level projection,
    // since Mongo field selection can't reach inside a Mixed value.
    // Per-activity allowlist of what the share page actually shows: deleting
    // known-bad keys still leaked notes, costs, entry fees and internal ids.
    const json = trip.toJSON() as any;
    json.itinerary = (Array.isArray(json.itinerary) ? json.itinerary : []).map((day: any) => ({
      day: day?.day,
      dayIndex: day?.dayIndex,
      activities: (day?.activities || []).map((a: any) => ({
        id: a?.id,
        title: a?.title,
        placeName: a?.placeName,
        time: a?.time,
        type: a?.type,
      })),
    }));
    // The real trip id let anyone keep addressing the trip after sharing
    // was turned off; the share page doesn't need it.
    delete json.id;
    delete json._id;
    Object.assign(json, citiesForGuest(json));
    res.json(json);
  },
);

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const createOrRotateInvite = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const rotate = Boolean(req.body?.rotate);
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

    let trip;
    if (rotate) {
      trip = await TripModel.findOneAndUpdate(
        { _id: req.params.id, userId },
        {
          $set: {
            inviteToken: nanoid(12),
            inviteEnabled: true,
            inviteExpiresAt: expiresAt,
          },
        },
        { returnDocument: "after" },
      );
    } else {
      await TripModel.findOneAndUpdate(
        { _id: req.params.id, userId, inviteToken: { $exists: false } },
        { $set: { inviteToken: nanoid(12) } },
      );
      trip = await TripModel.findOneAndUpdate(
        { _id: req.params.id, userId },
        { $set: { inviteEnabled: true, inviteExpiresAt: expiresAt } },
        { returnDocument: "after" },
      );
    }

    if (!trip) throw new NotFoundError("Trip not found or access denied");

    // The app only asks for the link to copy it, so this is the share.
    countTripEvent("shared", String(trip._id), String(userId));

    res.json({
      inviteToken: trip.inviteToken,
      inviteEnabled: Boolean(trip.inviteEnabled),
      inviteExpiresAt: trip.inviteExpiresAt,
    });
  },
);

export const disableInvite = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const trip = await TripModel.findOneAndUpdate(
      { _id: req.params.id, userId },
      { $set: { inviteEnabled: false }, $unset: { inviteToken: "", inviteExpiresAt: "" } },
      { returnDocument: "after" },
    );
    if (!trip) throw new NotFoundError("Trip not found or access denied");

    res.json({ inviteEnabled: false });
  },
);

/** Says nothing about the trip; the app shows its start page instead. */
const LEFT = { error: "Invite link not found or disabled", code: "LEFT_TRIP" };

export const getInvitePreview = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction) => {
    const { inviteToken } = req.params;
    const trip = await TripModel.findOne(
      { inviteToken, inviteEnabled: true },
      "userId destination places days startDate endDate groupSize travelStyle currency itinerary collaborators inviteExpiresAt imageUrl imageCredit inviteToken left",
    ).lean();

    if (!trip) throw new NotFoundError("Invite link not found or disabled");
    if (hasLeft(req, trip)) {
      res.status(404).json(LEFT);
      return;
    }

    if (trip.inviteExpiresAt && new Date(trip.inviteExpiresAt).getTime() < Date.now()) {
      res.status(410).json({ error: "This invite link has expired", code: "INVITE_EXPIRED" });
      return;
    }

    const memberIds = [
      String(trip.userId),
      ...(Array.isArray(trip.collaborators)
        ? trip.collaborators.filter((c: any) => !c.out).map((c: any) => String(c.userId))
        : []),
    ];
    const users = await UserModel.find({ _id: { $in: memberIds } })
      .select("firstName")
      .lean();
    const nameMap = new Map(
      users.map((u: any) => [String(u._id), String(u.firstName || "").trim()]),
    );
    const memberNames = memberIds
      .map((id) => nameMap.get(id) || "Guest")
      .map((n) => n.split(/\s+/)[0].slice(0, 24));

    const memberCount = memberIds.length;
    const itinerary = (Array.isArray(trip.itinerary) ? trip.itinerary : []).map((day: any) => ({
      day: day?.day,
      dayIndex: day?.dayIndex,
      activities: (Array.isArray(day?.activities) ? day.activities : []).map((a: any) => ({
        id: a?.id,
        title: a?.title,
        placeName: a?.placeName,
        time: a?.time,
        type: a?.type,
        votes: typeof a?.votes === "number" ? a.votes : 0,
        // One "in" or "skip" per vote, never whose.
        ...(Array.isArray(a?.vibeSignals) ? { vibeSignals: a.vibeSignals } : {}),
      })),
    }));

    // Someone who already joined goes straight back to their room.
    const viewer = req.user?._id || req.user?.id;
    const joined =
      viewer && trip.collaborators?.some((c: any) => String(c.userId) === String(viewer));

    // Wikipedia photos only: that address says nothing about the trip, and the
    // credit has to travel with it.
    const credit = trip.imageCredit;
    const photo =
      credit?.author && /^https:\/\/[a-z]+\.wikimedia\.org\//.test(trip.imageUrl ?? "")
        ? {
            imageUrl: trip.imageUrl,
            imageCredit: {
              author: credit.author,
              license: credit.license,
              licenseUrl: credit.licenseUrl,
              sourceUrl: credit.sourceUrl,
            },
          }
        : {};

    res.json({
      ...(joined ? { tripId: String(trip._id) } : {}),
      ...photo,
      destination: trip.destination,
      days: trip.days,
      ...citiesForGuest(trip),
      ...(trip.startDate ? { startDate: trip.startDate } : {}),
      ...(trip.endDate ? { endDate: trip.endDate } : {}),
      groupSize: trip.groupSize,
      travelStyle: trip.travelStyle,
      currency: trip.currency,
      memberCount,
      memberNames,
      itinerary,
    });
  },
);

const pendingGuestJoins = new Map<
  string,
  Promise<{
    status: number;
    body: any;
    cookieToken?: string;
  }>
>();

export const joinByInvite = asyncHandler(
  async (req: Request, res: Response, _next: NextFunction) => {
    const { inviteToken } = req.params;
    const rawReqId =
      typeof req.body?.joinRequestId === "string" ? req.body.joinRequestId.trim() : "";
    const existingUid = req.user?._id || req.user?.id ? String(req.user?._id || req.user?.id) : "";

    if (!existingUid && rawReqId) {
      const cacheKey = `${inviteToken}:${rawReqId}`;
      let pending = pendingGuestJoins.get(cacheKey);
      if (!pending) {
        pending = executeJoinByInvite(req, inviteToken, "");
        pendingGuestJoins.set(cacheKey, pending);
        setTimeout(() => pendingGuestJoins.delete(cacheKey), 30_000);
      }
      const result = await pending;
      if (result.cookieToken) setAuthCookie(req, res, result.cookieToken, true);
      if (result.status === 200) rememberHere(req, res, String(result.body.user.id));
      res.status(result.status).json(result.body);
      return;
    }

    const result = await executeJoinByInvite(req, inviteToken, existingUid);
    if (result.cookieToken) setAuthCookie(req, res, result.cookieToken, true);
    if (result.status === 200) rememberHere(req, res, String(result.body.user.id));
    res.status(result.status).json(result.body);
  },
);

async function executeJoinByInvite(
  req: Request,
  inviteToken: string,
  existingUid: string,
): Promise<{ status: number; body: any; cookieToken?: string }> {
  const trip = await TripModel.findOne({ inviteToken, inviteEnabled: true }).select("+left");
  if (!trip) throw new NotFoundError("Invite link not found or disabled");
  if (hasLeft(req, trip)) return { status: 404, body: LEFT };

  // An expired link still works for people already on the trip.
  const isMember =
    Boolean(existingUid) &&
    (String(trip.userId) === existingUid ||
      (trip.collaborators || []).some((c: any) => String(c.userId) === existingUid));
  if (!isMember && trip.inviteExpiresAt && new Date(trip.inviteExpiresAt).getTime() < Date.now()) {
    return { status: 410, body: { error: "This invite link has expired", code: "INVITE_EXPIRED" } };
  }

  let joinUserId = existingUid;
  let cookieToken: string | undefined;
  let userPayload: { id: string; firstName: string; isGuest: boolean; isRoomGuest: boolean };

  if (joinUserId) {
    const existingUser = await UserModel.findById(joinUserId)
      .select("firstName isGuest isRoomGuest")
      .lean();
    userPayload = {
      id: joinUserId,
      firstName: existingUser?.firstName || "Traveler",
      isGuest: Boolean(existingUser?.isGuest),
      isRoomGuest: Boolean((existingUser as any)?.isRoomGuest),
    };

    if (isMember) {
      return { status: 200, body: { tripId: String(trip._id), user: userPayload } };
    }
  } else {
    const rawName = typeof req.body?.displayName === "string" ? req.body.displayName : "";
    const cleanName = rawName.replace(/[<>]/g, "").trim();
    if (cleanName.length < 2 || cleanName.length > 24) {
      throw new BadRequestError("Nickname must be between 2 and 24 characters");
    }

    const agreedAt = requireConsent(req.body);
    const guestId = `guest_${nanoid()}`;
    const guestUser = await UserModel.create({
      _id: guestId,
      firstName: cleanName,
      agreedAt,
      isGuest: true,
      isRoomGuest: true,
    } as any);
    cookieToken = await issueSession(req, guestUser.id, { isGuest: true, isRoomGuest: true });

    joinUserId = guestUser.id;
    userPayload = {
      id: guestUser.id,
      firstName: cleanName,
      isGuest: true,
      isRoomGuest: true,
    };
  }

  const updatedTrip = await TripModel.findOneAndUpdate(
    {
      _id: trip._id,
      inviteToken,
      inviteEnabled: true,
      "collaborators.userId": { $ne: joinUserId },
      "collaborators.19": { $exists: false },
    },
    {
      $push: {
        collaborators: {
          userId: joinUserId,
          role: "viewer",
          joinedVia: "invite",
          joinedAt: new Date(),
        },
      },
    },
    { returnDocument: "after" },
  );

  if (!updatedTrip) {
    const recheck = await TripModel.findById(trip._id).select("collaborators").lean();
    const already = recheck?.collaborators?.some((c: any) => String(c.userId) === joinUserId);
    if (!already) {
      return { status: 409, body: { error: "This Trip Room is full (20 members max)" } };
    }
  } else {
    countTripEvent("joined", String(trip._id), joinUserId);
    socketService.broadcastMutation(
      String(trip._id),
      { type: "collaborators-updated", data: updatedTrip, silent: true },
      joinUserId,
    );
    void tellGroupAboutMember(updatedTrip, joinUserId, "joined");
  }

  return { status: 200, body: { tripId: String(trip._id), user: userPayload }, cookieToken };
}

export const parseSchedule = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const startedAt = Date.now();
    const userId = req.user?._id || req.user?.id || "unknown";
    try {
      // parseScheduleSchema (validate() middleware, trips.routes.ts) has
      // already rejected anything too short, groupSize <1, or a start date
      // in the past, and coerced groupSize/budget/startDate to the right
      // types — req.body is trustworthy on shape by this point. What's left
      // here is content sanitization: strip any HTML the textarea would
      // otherwise pass straight through into the AI prompt unchanged.
      const { scheduleText, startDate, groupSize, budget, currency } = req.body;
      const needs = dietNeeds(req.body.dietaryPreferences);
      const sanitizedScheduleText = String(scheduleText)
        .replace(/<[^>]*>/g, "")
        .trim();
      if (sanitizedScheduleText.length < 20) {
        throw new BadRequestError(
          "Please paste more detail about your trip — at least 20 characters.",
        );
      }
      const normalizedCurrency = currency || "INR";
      // parseScheduleSchema coerces this to a real Date (z.coerce.date(),
      // for the past-date check) — normalize to a plain "YYYY-MM-DD" once
      // here and reuse it everywhere below (the cache hash and the AI
      // prompt both need a startDate representation; a raw Date object's
      // implicit toString() in a template literal is deterministic but
      // timezone/locale-dependent and needlessly fragile for a cache key).
      const startDateStr: string | undefined = startDate
        ? new Date(startDate).toISOString().slice(0, 10)
        : undefined;

      // Rough day-count estimate from the pasted text itself (counts "Day N"
      // occurrences) — used only to steer getBudgetBracket before the AI has
      // actually parsed the schedule. Previously hardcoded to 1, which read
      // a 10-day ₹30,000 trip (₹3,000/day — "budget") as "premium"
      // (₹30,000/day) and steered the prompt toward suggesting paid
      // upgrades on what's actually a tight budget. Not exact — the AI's
      // own parsed `days` is the source of truth for everything after this
      // point — but a much closer estimate than assuming every trip is 1 day.
      const estimatedDays = Math.max(
        1,
        (sanitizedScheduleText.match(/\bday\s*\d+/gi) || []).length,
      );

      const aiService = new AiUtilitiesService();
      const budgetBracket = aiService.getBudgetBracket(
        budget,
        estimatedDays,
        groupSize,
        normalizedCurrency,
      );

      // Cache hash: sanitized input + group size + budget bracket (not the
      // exact budget — see getBudgetBracket) + currency + startDate. Budget
      // is deliberately bucketed (₹49,800 vs ₹50,000 should still hit the
      // same entry) but startDate is NOT interchangeable the same way — the
      // AI embeds concrete per-day dates in its response (it's told the
      // start date and asked to compute each day's date from it), so a
      // cached result from one startDate served to a request with a
      // different startDate would silently hand back the wrong dates. Live
      // review caught this before it shipped: a Sept-10 cached trip would
      // otherwise get served to a user who asked for Nov-15.
      // The leading number is the prompt's: raise it when the instructions change what
      // is saved, so plans read under the old ones aren't handed back. 2: prices are
      // for one person. 3: each day says which city it's in. Food needs are added only when there are some: they decide which
      // stops are marked.
      const diet = needs.length ? `|${needs.join(",").toLowerCase()}` : "";
      const hash = crypto
        .createHash("sha256")
        .update(
          `3|${sanitizedScheduleText}|${groupSize}|${budgetBracket}|${normalizedCurrency.toUpperCase()}|${startDateStr || "none"}${diet}`,
        )
        .digest("hex");

      const cached = await ImportPlanCacheModel.findOne({ hash })
        .lean()
        .catch(() => null);
      // Plans read before the tidying still need it.
      const kept = cached && tidyImportedPlan(cached.structuredJson);
      if (kept) {
        // Fire-and-forget — a logging write must never delay or fail the
        // response to the user (same reasoning as the cache-miss path
        // below and the account-export/delete-cascade pattern elsewhere
        // in this codebase: best-effort side effects don't block the
        // primary result).
        ImportPlanRequestLogModel.create({
          userId,
          cacheHit: true,
          durationMs: Date.now() - startedAt,
          aiModel: "cache",
        }).catch((e) => console.error("[TripsController] request log write failed:", e.message));
        return res.json(kept);
      }

      let loggedMeta: { model: string; tokensUsed?: number } = { model: "unknown" };
      const result = await aiService.parseSchedule(
        {
          scheduleText: sanitizedScheduleText + dietNote(needs),
          startDate: startDateStr,
          groupSize,
          budget,
          currency: normalizedCurrency,
        },
        (meta) => {
          loggedMeta = meta;
        },
      );
      keepDietMarks(result, needs);

      // Best-effort — per the original spec's own instruction ("if the DB
      // insert fails, still return the itinerary to the user"), neither of
      // these can block or fail the response.
      ImportPlanCacheModel.create({ hash, structuredJson: result }).catch((e) =>
        console.error("[TripsController] import-plan cache write failed:", e.message),
      );
      ImportPlanRequestLogModel.create({
        userId,
        cacheHit: false,
        durationMs: Date.now() - startedAt,
        aiModel: loggedMeta.model,
        tokensUsed: loggedMeta.tokensUsed,
      }).catch((e) => console.error("[TripsController] request log write failed:", e.message));

      res.json(result);
    } catch (error) {
      console.error("[TripsController] parseSchedule Error:", error);
      next(error);
    }
  },
);

export const getBudgetForecast = asyncHandler(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?._id || req.user?.id;
    const trip = await TripModel.findOne({
      _id: req.params.id,
      ...fullTripReadFilter(userId),
    }).lean();
    if (!trip) throw new NotFoundError("Trip not found");

    const aiService = new AiUtilitiesService();
    const forecast = await aiService.getBudgetForecast(trip);
    res.json(forecast);
  },
);
