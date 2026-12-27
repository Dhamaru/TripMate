import { z } from "zod";

export const addCollaboratorSchema = z.object({
  params: z.object({
    id: z.string().min(1, "Trip ID is required"),
  }),
  body: z.object({
    email: z.string().email(),
    role: z.enum(["editor", "viewer"]).default("editor"),
  }),
});

export const setOutSchema = z.object({
  params: z.object({ id: z.string().min(1), collaboratorId: z.string().min(1) }),
  body: z.object({ out: z.boolean() }),
});

const trip = z.object({ id: z.string().min(1) });

export const deadlineSchema = z.object({
  params: trip,
  body: z.object({
    closesAt: z.coerce
      .date()
      .refine((d) => d.getTime() < Date.now() + 366 * 86_400_000, "Pick a time within a year.")
      .nullable(),
  }),
});

export const decideSchema = z.object({
  params: trip,
  body: z.object({ activityId: z.string().min(1).max(100), keep: z.boolean() }),
});

export type AddCollaborator = z.infer<typeof addCollaboratorSchema>;
