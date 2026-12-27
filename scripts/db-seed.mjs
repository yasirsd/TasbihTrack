#!/usr/bin/env node
// Seed synthetic users and datasets into the isolated local database only.
// Usage: npm run db:seed
//        npm run db:seed -- --reset

import bcrypt from "bcryptjs";
import {
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  localDatabaseUrl,
} from "./lib/local-db.mjs";
import { SYNTHETIC_PASSWORD, buildSyntheticDataset } from "./lib/synthetic-data.mjs";

const reset = process.argv.includes("--reset");

async function upsertUser(client, dataset, passwordHash) {
  const existing = await client.query(
    "select id from users where username_normalized = $1",
    [dataset.username],
  );
  if (existing.rowCount && !reset) return existing.rows[0].id;
  if (existing.rowCount && reset) {
    await client.query("delete from users where id = $1", [existing.rows[0].id]);
  }
  const inserted = await client.query(
    `insert into users
       (username, username_normalized, password_hash, first_name, last_name, gender, avatar_config)
     values ($1,$2,$3,$4,$5,$6,null)
     returning id`,
    [
      dataset.username,
      dataset.username,
      passwordHash,
      dataset.firstName,
      dataset.lastName,
      dataset.gender,
    ],
  );
  return inserted.rows[0].id;
}

async function seedDataset(client, size, passwordHash) {
  const dataset = buildSyntheticDataset(size);
  const userId = await upsertUser(client, dataset, passwordHash);
  const trackerCount = await client.query(
    "select count(*)::int as n from trackers where user_id = $1",
    [userId],
  );
  if (trackerCount.rows[0].n > 0 && !reset) {
    return { size, skipped: true, userId };
  }

  const trackerIds = new Map();
  for (const tracker of dataset.trackers) {
    const inserted = await client.query(
      `insert into trackers
         (user_id, name, arabic_text, description, target_count, daily_target, target_date,
          status, is_pinned, sort_order, completed_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       returning id`,
      [
        userId,
        tracker.name,
        tracker.arabicText,
        tracker.description,
        tracker.targetCount,
        tracker.dailyTarget,
        tracker.targetDate,
        tracker.status,
        tracker.isPinned,
        tracker.sortOrder,
        tracker.status === "completed" ? new Date().toISOString() : null,
      ],
    );
    const trackerId = inserted.rows[0].id;
    trackerIds.set(tracker.key, trackerId);
    await client.query(
      `insert into tracker_events (user_id, tracker_id, event_type, event_data)
       values ($1,$2,'tracker_created',$3::jsonb)`,
      [userId, trackerId, JSON.stringify({ name: tracker.name })],
    );
    if (tracker.status === "completed") {
      await client.query(
        `insert into tracker_events (user_id, tracker_id, event_type, event_data)
         values ($1,$2,'completed',$3::jsonb)`,
        [userId, trackerId, JSON.stringify({ synthetic: true })],
      );
    }
  }

  const totals = new Map();
  const chunkSize = 200;
  for (let i = 0; i < dataset.entries.length; i += chunkSize) {
    const slice = dataset.entries.slice(i, i + chunkSize);
    const values = [];
    const params = [];
    let n = 1;
    for (const entry of slice) {
      const trackerId = trackerIds.get(entry.trackerKey);
      values.push(`($${n++},$${n++},$${n++},$${n++},$${n++})`);
      params.push(userId, trackerId, entry.amount, entry.entryDate, entry.note);
      totals.set(entry.trackerKey, (totals.get(entry.trackerKey) ?? 0) + entry.amount);
    }
    await client.query(
      `insert into progress_entries (user_id, tracker_id, amount, entry_date, note)
       values ${values.join(",")}`,
      params,
    );
  }

  for (const tracker of dataset.trackers) {
    const trackerId = trackerIds.get(tracker.key);
    const total = totals.get(tracker.key) ?? 0;
    for (const percent of [10, 25, 50, 75, 90, 100]) {
      if (total >= (tracker.targetCount * percent) / 100) {
        await client.query(
          `insert into tracker_events (user_id, tracker_id, event_type, event_data)
           values ($1,$2,'milestone_reached',$3::jsonb)
           on conflict do nothing`,
          [
            userId,
            trackerId,
            JSON.stringify({
              percent,
              totalAtTime: total,
              targetAtTime: tracker.targetCount,
            }),
          ],
        );
      }
    }
  }

  return {
    size,
    skipped: false,
    userId,
    trackers: dataset.trackers.length,
    entries: dataset.entries.length,
  };
}

async function main() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "db:seed");

  const client = await connectLocal();
  const passwordHash = await bcrypt.hash(SYNTHETIC_PASSWORD, 12);
  const results = [];
  for (const size of ["small", "medium", "large"]) {
    results.push(await seedDataset(client, size, passwordHash));
  }
  const counts = await client.query(`
    select
      (select count(*)::int from users) as users,
      (select count(*)::int from trackers) as trackers,
      (select count(*)::int from progress_entries) as entries,
      (select count(*)::int from tracker_events) as events
  `);
  await client.end();

  console.log("Synthetic seed complete. No production data was used.");
  for (const row of results) {
    if (row.skipped) {
      console.log(`${row.size}: already present (use --reset to rebuild)`);
    } else {
      console.log(`${row.size}: ${row.trackers} trackers, ${row.entries} entries`);
    }
  }
  console.log(
    `Totals: ${counts.rows[0].users} users, ${counts.rows[0].trackers} trackers, ${counts.rows[0].entries} entries, ${counts.rows[0].events} journey events`,
  );
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
