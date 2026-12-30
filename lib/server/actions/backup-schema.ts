// Backup payload shape.
//
// Extracted from `backup-actions.ts` so it can be imported by tests without
// pulling in the `"server-only"` module. The server action re-exports it so
// there is exactly one source of truth for the schema.
import { boundedArray } from "./bounded-array";
import { z } from "zod";

export const BACKUP_VERSION = 2;

/** Generous caps so a family backup still imports, while unbounded arrays cannot exhaust memory. */
export const BACKUP_MAX_TRACKERS = 1_000;
export const BACKUP_MAX_ENTRIES = 100_000;

export const backupPayloadSchema = z.object({
  version: z.literal(BACKUP_VERSION),
  exportedAt: z.string(),
  trackers: boundedArray(
      z.object({
        externalId: z.string().optional(),
        name: z.string().min(1).max(120),
        arabicText: z.string().max(200).optional(),
        description: z.string().max(500).optional(),
        targetCount: z.number().int().positive(),
        dailyTarget: z.number().int().positive().optional(),
        targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date.").optional(),
        status: z.enum(["active", "paused", "completed", "archived"]),
        isPinned: z.boolean().optional(),
        sortOrder: z.number().int().optional(),
        startedAt: z.string().optional(),
        completedAt: z.string().optional(),
      }),
      BACKUP_MAX_TRACKERS,
    ),
  entries: boundedArray(
      z.object({
        trackerExternalId: z.string(),
        amount: z.number().int().positive(),
        entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date."),
        note: z.string().max(500).optional(),
        createdAt: z.string().optional(),
      }),
      BACKUP_MAX_ENTRIES,
    ),
}).superRefine((data, ctx) => {
  const trackerIds = new Set(
    data.trackers.map((tracker) => tracker.externalId).filter((id): id is string => Boolean(id)),
  );
  data.entries.forEach((entry, index) => {
    if (!trackerIds.has(entry.trackerExternalId)) {
      ctx.addIssue({
        code: "custom",
        message: "Backup entry does not match a goal in this file.",
        path: ["entries", index, "trackerExternalId"],
      });
    }
  });
});

export type CloudBackupPayload = z.infer<typeof backupPayloadSchema>;
