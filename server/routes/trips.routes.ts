import { Router } from "express";
import * as tripsController from "../controllers/trips.controller";

import * as itineraryController from "../controllers/itinerary.controller";
import * as expenseController from "../controllers/expense.controller";
import * as collaboratorController from "../controllers/collaborator.controller";
import { putPlaces } from "../controllers/places.controller";
import * as votingController from "../controllers/voting.controller";
import { validate } from "../middleware/validate";
import { optionalAuth, requireAuth } from "../middleware/auth.middleware";
import {
  apiProxyLimiter,
  generationLimiter,
  aiLimiter,
  importPlanLimiter,
  tripImageLimiter,
  inviteLimiter,
  invitePreviewLimiter,
  inviteTokenJoinLimiter,
  inviteIpJoinLimiter,
} from "../middleware/rateLimit.middleware";
import {
  createTripSchema,
  updateTripSchema,
  parseScheduleSchema,
  putPlacesSchema,
} from "../schemas/trip.schemas";
import {
  addActivitySchema,
  updateActivitySchema,
  reorderItinerarySchema,
  trimItinerarySchema,
  deleteActivitySchema,
} from "../schemas/itinerary.schemas";
import { addExpenseSchema, updateExpenseSchema } from "../schemas/expense.schemas";
import {
  addCollaboratorSchema,
  deadlineSchema,
  decideSchema,
  setOutSchema,
} from "../schemas/collaborator.schemas";

const router = Router();

// Public routes (No auth required)
router.get("/public/:shareId", tripsController.getPublicTrip);
router.get(
  "/invite/:inviteToken",
  invitePreviewLimiter,
  optionalAuth,
  tripsController.getInvitePreview,
);
router.post(
  "/invite/:inviteToken/join",
  optionalAuth,
  inviteIpJoinLimiter,
  inviteTokenJoinLimiter,
  tripsController.joinByInvite,
);

// Secure all other trip routes
router.use(requireAuth);

// Trip CRUD
router.get("/", tripsController.getTrips);
router.post("/", validate(createTripSchema), tripsController.createTrip);
router.get("/cost-inputs", apiProxyLimiter, tripsController.costInputs);
router.get("/:id", tripsController.getTrip);
router.put("/:id", validate(updateTripSchema), tripsController.updateTrip);
router.put("/:id/places", validate(putPlacesSchema), putPlaces);
router.delete("/:id", tripsController.deleteTrip);

// Sharing & Invite Links
router.post("/:id/share", tripsController.shareTrip);
router.post("/:id/invite", tripsController.createOrRotateInvite);
router.delete("/:id/invite", tripsController.disableInvite);

// AI Itinerary Generation (Internal/Sync)
router.post("/generate-itinerary", generationLimiter, tripsController.generateItinerary);

// Parse user's own schedule text into structured itinerary
// requireAuth not repeated here — router.use(requireAuth) above already
// covers every route below it, this one included.
router.post(
  "/parse-schedule",
  importPlanLimiter,
  validate(parseScheduleSchema),
  tripsController.parseSchedule,
);

// Expense management
router.post("/:id/expenses", validate(addExpenseSchema), expenseController.addExpense);
router.put(
  "/:id/expenses/:expenseId",
  validate(updateExpenseSchema),
  expenseController.updateExpense,
);
router.delete("/:id/expenses/:expenseId", expenseController.deleteExpense);

// Itinerary management
router.post(
  "/:id/itinerary/activity",
  validate(addActivitySchema),
  itineraryController.addActivity,
);
router.put(
  "/:id/itinerary/activity/:activityId",
  validate(updateActivitySchema),
  itineraryController.updateActivity,
);
router.delete(
  "/:id/itinerary/activity/:activityId",
  validate(deleteActivitySchema),
  itineraryController.deleteActivity,
);
router.put(
  "/:id/itinerary/reorder",
  validate(reorderItinerarySchema),
  itineraryController.reorderItinerary,
);
router.post("/:id/itinerary/vote", itineraryController.toggleVote);
router.put("/:id/voting", validate(deadlineSchema), votingController.putDeadline);
router.post("/:id/voting/close", votingController.closeVoting);
router.post("/:id/voting/decide", validate(decideSchema), votingController.decide);
router.put("/:id/itinerary/trim", validate(trimItinerarySchema), itineraryController.trimItinerary);

// Collaborators management
router.get("/:id/collaborators", collaboratorController.getCollaborators);
router.post(
  "/:id/collaborators",
  inviteLimiter,
  validate(addCollaboratorSchema),
  collaboratorController.addCollaborator,
);
router.delete("/:id/collaborators/:collaboratorId", collaboratorController.removeCollaborator);
router.get("/:id/left", collaboratorController.getLeft);
router.delete("/:id/left/:leftId", collaboratorController.allowBack);
router.put(
  "/:id/collaborators/:collaboratorId/out",
  validate(setOutSchema),
  collaboratorController.setCollaboratorOut,
);

// AI Suggestions & Content
router.get("/:id/hacks", aiLimiter, tripsController.getHacks);
router.get("/:id/quiet-places", aiLimiter, tripsController.getQuietPlaces);
router.get("/:id/budget-forecast", tripsController.getBudgetForecast);
router.post("/:id/discover", aiLimiter, tripsController.discoverPlaces);
router.post("/:id/ai-recommendations", aiLimiter, tripsController.getAiRecommendations);
router.post("/:id/image", tripImageLimiter, tripsController.forceUpdateImage);

export default router;
