"use server";

import "server-only";
import { query, queryOne } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { entryFromRow, type EntryRow } from "@/lib/server/serializers";
import { dateKeySchema, uuidSchema } from "@/lib/validation";
import {
  HISTORY_DAY_TOTALS_SQL,
  HISTORY_PAGE_SQL,
  HISTORY_SUMMARY_SQL,
  HISTORY_TRACKER_TOTALS_SQL,
  clampHistoryLimit,
  cursorFromEntry,
  historyTimestamp,
  type HistoryCursor,
  type HistoryDayTotal,
  type HistoryPageInput,
  type HistoryPageResult,
  type HistorySummary,
} from "@/lib/history/page";
import { z } from "zod";

const cursorSchema = z.object({
  entryDate: dateKeySchema,
  createdAt: z.string().min(1),
  id: uuidSchema,
});

const pageSchema = z.object({
  trackerId: uuidSchema.optional(),
  fromDate: dateKeySchema.optional(),
  toDate: dateKeySchema.optional(),
  cursor: cursorSchema.nullable().optional(),
  limit: z.number().int().positive().max(80).optional(),
});

const summarySchema = z.object({
  trackerId: uuidSchema.optional(),
  today: dateKeySchema,
  fromDate: dateKeySchema.optional(),
  toDate: dateKeySchema.optional(),
  pendingIds: z.array(uuidSchema).max(200).optional(),
});

function dateKey(value: string | Date): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function iso(value: string | Date): string {
  if (typeof value === "string" && value.length > 0) return historyTimestamp(value);
  return historyTimestamp(value instanceof Date ? value.toISOString() : new Date(value).toISOString());
}

async function assertOwnedTracker(userId: string, trackerId?: string) {
  if (!trackerId) return;
  const row = await queryOne<{ id: string }>(
    `select id from trackers where id = $1 and user_id = $2`,
    [trackerId, userId],
  );
  if (!row) throw new Error("Tracker not found");
}

export async function listHistoryPageAction(
  input: HistoryPageInput = {},
): Promise<HistoryPageResult> {
  const user = await requireUser();
  const parsed = pageSchema.parse(input);
  await assertOwnedTracker(user.id, parsed.trackerId);
  const limit = clampHistoryLimit(parsed.limit);
  const cursor = parsed.cursor ?? null;
  const rows = await query<EntryRow>(HISTORY_PAGE_SQL, [
    user.id,
    parsed.trackerId ?? null,
    parsed.fromDate ?? null,
    parsed.toDate ?? null,
    cursor?.entryDate ?? null,
    cursor?.createdAt ?? null,
    cursor?.id ?? null,
    limit + 1,
  ]);
  const mapped = rows.map((row) => {
    const entry = entryFromRow(row);
    return { ...entry, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
  });
  const extra = mapped.length > limit;
  const entries = extra ? mapped.slice(0, limit) : mapped;
  const dates = [...new Set(entries.map((entry) => entry.entryDate))];
  const totals = dates.length
    ? await query<{ entry_date: string | Date; total: string | number; count: number }>(
        HISTORY_DAY_TOTALS_SQL,
        [
          user.id,
          parsed.trackerId ?? null,
          parsed.fromDate ?? null,
          parsed.toDate ?? null,
          dates,
        ],
      )
    : [];
  const dayTotals: HistoryDayTotal[] = totals.map((row) => ({
    date: dateKey(row.entry_date),
    total: Number(row.total),
    count: Number(row.count),
  }));
  const last = entries.at(-1);
  return {
    entries,
    nextCursor: extra && last ? cursorFromEntry(last) : null,
    dayTotals,
  };
}

export async function historySummaryAction(input: {
  trackerId?: string;
  today: string;
  fromDate?: string;
  toDate?: string;
  pendingIds?: string[];
}): Promise<HistorySummary> {
  const user = await requireUser();
  const parsed = summarySchema.parse(input);
  await assertOwnedTracker(user.id, parsed.trackerId);
  const totals = await queryOne<{
    all_time: string | number;
    today: string | number;
    range_total: string | number;
  }>(HISTORY_SUMMARY_SQL, [
    user.id,
    parsed.trackerId ?? null,
    parsed.today,
    parsed.fromDate ?? null,
    parsed.toDate ?? null,
  ]);
  const trackerRows = parsed.trackerId
    ? []
    : await query<{ tracker_id: string; total: string | number }>(
        HISTORY_TRACKER_TOTALS_SQL,
        [user.id, parsed.fromDate ?? null, parsed.toDate ?? null],
      );
  const pendingIds = parsed.pendingIds ?? [];
  const confirmedPending = pendingIds.length
    ? await query<{ id: string }>(
        `select id from progress_entries
          where user_id = $1 and deleted_at is null and id = any($2::uuid[])`,
        [user.id, pendingIds],
      )
    : [];
  return {
    allTime: Number(totals?.all_time ?? 0),
    today: Number(totals?.today ?? 0),
    rangeTotal: Number(totals?.range_total ?? 0),
    trackerTotals: trackerRows.map((row) => ({
      trackerId: row.tracker_id,
      total: Number(row.total),
    })),
    confirmedPendingIds: confirmedPending.map((row) => row.id),
  };
}

export type { HistoryCursor, HistoryPageInput, HistoryPageResult, HistorySummary };
