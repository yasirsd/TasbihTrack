import "server-only";
import type { PoolClient } from "pg";
import { crossedMilestones, MILESTONE_PERCENTS } from "@/lib/calculations/milestones";
import { markCompleted } from "@/lib/server/tracker-helpers";
import type { TrackerRow } from "@/lib/server/serializers";
import { ARCHIVED_PROGRESS_MESSAGE } from "@/lib/progress/status";

export async function totalForTrackerInTx(client: PoolClient, trackerId: string): Promise<number> {
  const row = await client.query<{ total: string | null }>(
    `select coalesce(sum(amount), 0)::text as total
       from progress_entries
      where tracker_id = $1 and deleted_at is null`,
    [trackerId],
  );
  return Number(row.rows[0]?.total ?? 0);
}

export async function lockTrackerForUser(
  client: PoolClient,
  trackerId: string,
  userId: string,
): Promise<TrackerRow> {
  const trackerRow = await client.query<TrackerRow>(
    `select * from trackers where id = $1 and user_id = $2 and deleted_at is null for update`,
    [trackerId, userId],
  );
  if (trackerRow.rowCount === 0) throw new Error("Tracker not found");
  return trackerRow.rows[0];
}

export function assertTrackerAcceptsNewProgress(tracker: TrackerRow): void {
  if (tracker.status === "archived") {
    throw new Error(ARCHIVED_PROGRESS_MESSAGE);
  }
}

async function latestMilestone(
  client: PoolClient,
  trackerId: string,
  percent: number,
  target: number,
): Promise<{ id: string; cycle: number; superseded: boolean } | null> {
  const row = await client.query<{ id: string; cycle: string | null; superseded: string | null }>(
    `select id,
            coalesce(event_data->>'cycle', '1') as cycle,
            event_data->>'superseded' as superseded
       from tracker_events
      where tracker_id = $1
        and event_type = 'milestone_reached'
        and event_data->>'percent' = $2
        and event_data->>'targetAtTime' = $3
      order by coalesce((event_data->>'cycle')::int, 1) desc, occurred_at desc
      limit 1`,
    [trackerId, String(percent), String(target)],
  );
  if (row.rowCount === 0) return null;
  return {
    id: row.rows[0].id,
    cycle: Number(row.rows[0].cycle ?? 1),
    superseded: row.rows[0].superseded === "true",
  };
}

export async function recordMilestoneIfNeeded(
  client: PoolClient,
  userId: string,
  trackerId: string,
  percent: number,
  totalAtTime: number,
  target: number,
): Promise<boolean> {
  const latest = await latestMilestone(client, trackerId, percent, target);
  if (latest && !latest.superseded) return false;
  const cycle = latest ? latest.cycle + 1 : 1;
  const inserted = await client.query(
    `insert into tracker_events (user_id, tracker_id, event_type, event_data)
     values ($1, $2, 'milestone_reached', $3::jsonb)
     on conflict do nothing`,
    [
      userId,
      trackerId,
      JSON.stringify({
        percent,
        totalAtTime,
        targetAtTime: target,
        cycle,
      }),
    ],
  );
  return Boolean(inserted.rowCount && inserted.rowCount > 0);
}

async function supersedeMilestoneIfNeeded(
  client: PoolClient,
  trackerId: string,
  percent: number,
  target: number,
): Promise<void> {
  const latest = await latestMilestone(client, trackerId, percent, target);
  if (!latest || latest.superseded) return;
  await client.query(
    `update tracker_events
        set event_data = event_data || '{"superseded": true}'::jsonb
      where id = $1`,
    [latest.id],
  );
}

export async function recordCrossedMilestones(
  client: PoolClient,
  userId: string,
  trackerId: string,
  prevTotal: number,
  nextTotal: number,
  target: number,
): Promise<number[]> {
  const newMilestones: number[] = [];
  for (const pct of crossedMilestones(prevTotal, nextTotal, target)) {
    const inserted = await recordMilestoneIfNeeded(
      client,
      userId,
      trackerId,
      pct,
      nextTotal,
      target,
    );
    if (inserted && pct < 100) newMilestones.push(pct);
  }
  return newMilestones;
}

export async function reconcileTrackerProgress(
  client: PoolClient,
  userId: string,
  tracker: TrackerRow,
  options: { reason: "edit" | "delete"; previousTotal: number },
): Promise<{ total: number; reopened: boolean; completed: boolean }> {
  const target = Number(tracker.target_count);
  const total = await totalForTrackerInTx(client, tracker.id);
  const currentPct = target > 0 ? (total / target) * 100 : 0;

  for (const pct of MILESTONE_PERCENTS) {
    if (currentPct >= pct) {
      await recordMilestoneIfNeeded(client, userId, tracker.id, pct, total, target);
    } else {
      await supersedeMilestoneIfNeeded(client, tracker.id, pct, target);
    }
  }

  await client.query(
    `insert into tracker_events (user_id, tracker_id, event_type, event_data)
     values ($1, $2, 'progress_corrected', $3::jsonb)`,
    [
      userId,
      tracker.id,
      JSON.stringify({
        previousTotal: options.previousTotal,
        totalAtTime: total,
        targetAtTime: target,
        reason: options.reason,
      }),
    ],
  );

  let reopened = false;
  let completed = false;
  if (tracker.status === "completed" && total < target) {
    await client.query(
      `update trackers
          set status = 'active', completed_at = null
        where id = $1 and user_id = $2`,
      [tracker.id, userId],
    );
    await client.query(
      `insert into tracker_events (user_id, tracker_id, event_type, event_data)
       values ($1, $2, 'reopened', $3::jsonb)`,
      [
        userId,
        tracker.id,
        JSON.stringify({
          totalAtTime: total,
          targetAtTime: target,
          reason: "correction",
        }),
      ],
    );
    reopened = true;
  } else if (tracker.status === "active" && total >= target) {
    await markCompleted(client, userId, tracker.id, total);
    completed = true;
  }

  return { total, reopened, completed };
}

export async function completeIfActiveTargetReached(
  client: PoolClient,
  userId: string,
  tracker: TrackerRow,
  nextTotal: number,
): Promise<boolean> {
  const target = Number(tracker.target_count);
  if (nextTotal >= target && tracker.status === "active") {
    await markCompleted(client, userId, tracker.id, nextTotal);
    return true;
  }
  return false;
}
