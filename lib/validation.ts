import { z } from "zod";

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Username needs at least 3 characters.")
  .max(20, "Username must be 20 characters or fewer.")
  .regex(/^[a-z0-9_]+$/, "Use lowercase letters, numbers, and underscore only.");

/** Sign-in, current-password, and owner reauthentication. Existing hashes stay valid. */
export const passwordSchema = z
  .string()
  .min(6, "Password needs at least 6 characters.")
  .max(256, "Password is too long.");

export const NEW_PASSWORD_MAX_UTF8_BYTES = 72;

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Newly chosen passwords for registration, password change, and recovery reset.
 * bcrypt only uses the first 72 UTF-8 bytes, so a longer value is rejected
 * instead of being truncated. Composition rules are not applied.
 */
export const newPasswordSchema = z
  .string()
  .min(6, "Password needs at least 6 characters.")
  .refine((value) => utf8ByteLength(value) <= NEW_PASSWORD_MAX_UTF8_BYTES, {
    message: "Password is too long.",
  });

export const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date.");

export const positiveIntSchema = z
  .number({ error: "Must be a number." })
  .int()
  .positive()
  .max(1_000_000_000_000, "That number is too large.");

/** Zod 3 `z.string().uuid()` accepted any 8-4-4-4-12 hex value. */
export const uuidSchema = z.guid({ error: "Invalid uuid" });

export const createTrackerSchema = z.object({
  clientId: uuidSchema.optional(),
  name: z.string().trim().min(1, "Please give this goal a name.").max(120),
  arabicText: z.string().trim().max(300).optional(),
  description: z.string().trim().max(600).optional(),
  targetCount: positiveIntSchema,
  dailyTarget: positiveIntSchema.optional(),
  targetDate: dateKeySchema.optional(),
  startingProgress: positiveIntSchema.optional(),
  entryDate: dateKeySchema.optional(),
});

export const updateTrackerSchema = z.object({
  id: uuidSchema,
  name: z.string().trim().min(1).max(120).optional(),
  arabicText: z.string().trim().max(300).nullable().optional(),
  description: z.string().trim().max(600).nullable().optional(),
  targetCount: positiveIntSchema.optional(),
  dailyTarget: positiveIntSchema.nullable().optional(),
  targetDate: dateKeySchema.nullable().optional(),
  status: z.enum(["active", "paused", "completed", "archived"]).optional(),
  isPinned: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export const createEntrySchema = z.object({
  clientId: uuidSchema.optional(),
  trackerId: uuidSchema,
  amount: positiveIntSchema,
  entryDate: dateKeySchema.optional(),
  note: z.string().trim().max(500).optional(),
});

export const updateEntrySchema = z.object({
  id: uuidSchema,
  amount: positiveIntSchema.optional(),
  entryDate: dateKeySchema.optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export const recoverQueuedWriteSchema = z.object({
  clientId: uuidSchema,
  originalTrackerId: uuidSchema,
  trackerId: uuidSchema,
  amount: positiveIntSchema,
  entryDate: dateKeySchema,
  note: z.string().trim().max(500).optional(),
});
