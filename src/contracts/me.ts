import { z } from "zod";
import { appPreferencesSchema, learningPreferencesSchema } from "./preferences";

export const meResponseSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  emailVerified: z.boolean(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  onboarded: z.boolean(),
  appPreferences: appPreferencesSchema,
  learningPreferences: learningPreferencesSchema,
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** Only the display name is editable. Email comes from the Google account and is never client-supplied. */
export const profilePatchSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict();
export type ProfilePatch = z.infer<typeof profilePatchSchema>;

export const sessionSummarySchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  current: z.boolean(),
  userAgent: z.string().nullable(),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;
