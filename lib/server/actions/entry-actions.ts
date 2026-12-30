"use server";

import "server-only";
import crypto from "node:crypto";
import { withTransaction } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { entryFromRow, type EntryRow } from "@/lib/server/serializers";
import { createEntrySchema, recoverQueuedWriteSchema, updateEntrySchema } from "@/lib/validation";
import type { CreateEntryInput, CreateEntryResult, ProgressEntry, UpdateEntryInput } from "@/lib/data/types";
import {
  assertTrackerAcceptsNewProgress,
  completeIfActiveTargetReached,
  lockTrackerForUser,
  reconcileTrackerProgress,
  recordCrossedMilestones,
  totalForTrackerInTx,
} from "@/lib/server/progress-lifecycle";
import { todayLocalKey } from "@/lib/server/tracker-helpers";
import { ARCHIVED_PROGRESS_MESSAGE, TRACKER_NOT_FOUND_MESSAGE } from "@/lib/progress/status";

function rejectedCreate(
  code: NonNullable<CreateEntryResult["rejected"]>["code"],
  message: string,
): CreateEntryResult {
  return { entry: null, newMilestones: [], completed: false, rejected: { code, message } };
}

function rejectionFromError(err: unknown): CreateEntryResult | null {
  const message = (err as Error)?.message ?? "";
  if (message.trim() === TRACKER_NOT_FOUND_MESSAGE) {
    return rejectedCreate("tracker_not_found", TRACKER_NOT_FOUND_MESSAGE);
  }
  if (message === ARCHIVED_PROGRESS_MESSAGE) {
    return rejectedCreate("archived", ARCHIVED_PROGRESS_MESSAGE);
  }
  if (message.trim() === "Entry not found") {
    return rejectedCreate("entry_not_found", "Entry not found");
  }
  if (message.trim() === "This goal is still available.") {
    return rejectedCreate("goal_available", "This goal is still available.");
  }
  return null;
}

async function existingEntryForUser(
  client: Parameters<typeof lockTrackerForUser>[0],
  id: string,
  userId: string,
): Promise<EntryRow | null> {
  const existing = await client.query<EntryRow>(
    `select * from progress_entries where id = $1 and user_id = $2 and deleted_at is null`,
    [id, userId],
  );
  return existing.rows[0] ?? null;
}

export async function createEntryAction(input: CreateEntryInput): Promise<CreateEntryResult> {
  const user = await requireUser();
  const parsed = createEntrySchema.parse(input);
  // Idempotency: if the client provides a UUID (offline-queue flush,
  // retried mutation), we insert with that id and ON CONFLICT DO NOTHING.
  // A repeat of the same id is a no-op and returns the existing row with
  // newMilestones=[] so no celebration replays.
  const id = parsed.clientId ?? crypto.randomUUID();
  try {
  return await withTransaction(async (client) => {
    const tracker = await lockTrackerForUser(client, parsed.trackerId, user.id);
    const replay = await existingEntryForUser(client, id, user.id);
    if (replay) {
      return { entry: entryFromRow(replay), newMilestones: [], completed: false };
    }
    const foreign = await client.query(
      `select id from progress_entries where id = $1`,
      [id],
    );
    if ((foreign.rowCount ?? 0) > 0) throw new Error("Entry not found");

    assertTrackerAcceptsNewProgress(tracker);
    const prevTotal = await totalForTrackerInTx(client, parsed.trackerId);
    const insert = await client.query<EntryRow>(
      `insert into progress_entries (id, user_id, tracker_id, amount, entry_date, note)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (id) do nothing
       returning *`,
      [
        id,
        user.id,
        parsed.trackerId,
        parsed.amount,
        parsed.entryDate ?? todayLocalKey(),
        parsed.note ?? null,
      ],
    );
    if (insert.rowCount === 0) {
      const existing = await existingEntryForUser(client, id, user.id);
      if (!existing) throw new Error("Entry not found");
      return { entry: entryFromRow(existing), newMilestones: [], completed: false };
    }
    const nextTotal = prevTotal + parsed.amount;
    const target = Number(tracker.target_count);
    const newMilestones = await recordCrossedMilestones(
      client,
      user.id,
      parsed.trackerId,
      prevTotal,
      nextTotal,
      target,
    );
    const completed = await completeIfActiveTargetReached(client, user.id, tracker, nextTotal);
    return {
      entry: entryFromRow(insert.rows[0]),
      newMilestones,
      completed,
    };
  });
  } catch (err) {
    const rejected = rejectionFromError(err);
    if (rejected) return rejected;
    throw err;
  }
}

export async function recoverQueuedWriteAction(input: {
  clientId: string;
  originalTrackerId: string;
  trackerId: string;
  amount: number;
  entryDate: string;
  note?: string;
}): Promise<CreateEntryResult> {
  const user = await requireUser();
  const parsed = recoverQueuedWriteSchema.parse(input);
  try {
  return await withTransaction(async (client) => {
    const original = await client.query(
      `select id from trackers where id = $1 and user_id = $2 and deleted_at is null`,
      [parsed.originalTrackerId, user.id],
    );
    if ((original.rowCount ?? 0) > 0) {
      throw new Error("This goal is still available.");
    }
    const destination = await lockTrackerForUser(client, parsed.trackerId, user.id);
    assertTrackerAcceptsNewProgress(destination);

    const replay = await existingEntryForUser(client, parsed.clientId, user.id);
    if (replay) {
      if (replay.tracker_id !== parsed.trackerId) throw new Error("Entry not found");
      return { entry: entryFromRow(replay), newMilestones: [], completed: false };
    }
    const foreign = await client.query(`select id from progress_entries where id = $1`, [parsed.clientId]);
    if ((foreign.rowCount ?? 0) > 0) throw new Error("Entry not found");

    const prevTotal = await totalForTrackerInTx(client, parsed.trackerId);
    const insert = await client.query<EntryRow>(
      `insert into progress_entries (id, user_id, tracker_id, amount, entry_date, note)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (id) do nothing
       returning *`,
      [
        parsed.clientId,
        user.id,
        parsed.trackerId,
        parsed.amount,
        parsed.entryDate,
        parsed.note ?? null,
      ],
    );
    if (insert.rowCount === 0) {
      const existing = await existingEntryForUser(client, parsed.clientId, user.id);
      if (!existing || existing.tracker_id !== parsed.trackerId) throw new Error("Entry not found");
      return { entry: entryFromRow(existing), newMilestones: [], completed: false };
    }
    const nextTotal = prevTotal + parsed.amount;
    const target = Number(destination.target_count);
    const newMilestones = await recordCrossedMilestones(
      client,
      user.id,
      parsed.trackerId,
      prevTotal,
      nextTotal,
      target,
    );
    const completed = await completeIfActiveTargetReached(client, user.id, destination, nextTotal);
    return {
      entry: entryFromRow(insert.rows[0]),
      newMilestones,
      completed,
    };
  });
  } catch (err) {
    const rejected = rejectionFromError(err);
    if (rejected) return rejected;
    throw err;
  }
}

export async function updateEntryAction(input: UpdateEntryInput & { id: string }): Promise<ProgressEntry> {
  const user = await requireUser();
  const parsed = updateEntrySchema.parse(input);
  return withTransaction(async (client) => {
    const existing = await client.query<EntryRow>(
      `select * from progress_entries where id = $1 and user_id = $2 and deleted_at is null for update`,
      [parsed.id, user.id],
    );
    if (existing.rowCount === 0) throw new Error("Entry not found");
    const tracker = await lockTrackerForUser(client, existing.rows[0].tracker_id, user.id);
    const previousTotal = await totalForTrackerInTx(client, tracker.id);
    const fields: string[] = [];
    const values: unknown[] = [];
    let i = 1;
    if (parsed.amount !== undefined) {
      fields.push(`amount = $${i++}`);
      values.push(parsed.amount);
    }
    if (parsed.entryDate !== undefined) {
      fields.push(`entry_date = $${i++}`);
      values.push(parsed.entryDate);
    }
    if (parsed.note !== undefined) {
      fields.push(`note = $${i++}`);
      values.push(parsed.note);
    }
    if (fields.length === 0) return entryFromRow(existing.rows[0]);
    values.push(parsed.id);
    values.push(user.id);
    const updated = await client.query<EntryRow>(
      `update progress_entries set ${fields.join(", ")}
         where id = $${i++} and user_id = $${i++}
       returning *`,
      values,
    );
    await reconcileTrackerProgress(client, user.id, tracker, {
      reason: "edit",
      previousTotal,
    });
    return entryFromRow(updated.rows[0]);
  });
}

export async function deleteEntryAction(id: string): Promise<void> {
  const user = await requireUser();
  await withTransaction(async (client) => {
    const existing = await client.query<EntryRow>(
      `select * from progress_entries where id = $1 and user_id = $2 and deleted_at is null for update`,
      [id, user.id],
    );
    if (existing.rowCount === 0) return;
    const tracker = await lockTrackerForUser(client, existing.rows[0].tracker_id, user.id);
    const previousTotal = await totalForTrackerInTx(client, tracker.id);
    await client.query(
      `delete from progress_entries where id = $1 and user_id = $2`,
      [id, user.id],
    );
    await reconcileTrackerProgress(client, user.id, tracker, {
      reason: "delete",
      previousTotal,
    });
  });
}
