#!/usr/bin/env node
// Local isolated payload breakdown. Not a production measurement.

import { prepareLocal } from "./lib/phase3-local.mjs";
import { loadDevelopmentEnv, connectLocal, assertNotProductionUrl, localDatabaseUrl } from "./lib/local-db.mjs";

function bytes(value) {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function dateKey(value) {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

await prepareLocal();
loadDevelopmentEnv();
assertNotProductionUrl(process.env.POSTGRES_URL ?? localDatabaseUrl(), "payload breakdown");
const client = await connectLocal();
const users = await client.query(
  "select id, username_normalized from users where username_normalized like 'bench_%' order by 1",
);

for (const user of users.rows) {
  const trackers = await client.query(
    `select * from trackers where user_id = $1 and deleted_at is null
      order by is_pinned desc, sort_order asc, created_at asc`,
    [user.id],
  );
  const entries = await client.query(
    `select * from progress_entries where user_id = $1 and deleted_at is null
      order by entry_date desc, created_at desc`,
    [user.id],
  );
  const daily = await client.query(
    `select tracker_id, entry_date, sum(amount)::bigint as amount
       from progress_entries
      where user_id = $1 and deleted_at is null
      group by tracker_id, entry_date
      order by entry_date desc`,
    [user.id],
  );
  const recent = await client.query(
    `select tracker_id, amount
       from (
         select tracker_id, amount,
                row_number() over (
                  partition by tracker_id
                  order by entry_date desc, created_at desc
                ) as rn
           from progress_entries
          where user_id = $1 and deleted_at is null
       ) ranked
      where rn <= 40
      order by tracker_id, rn`,
    [user.id],
  );

  const mappedTrackers = trackers.rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    name: row.name,
    arabicText: row.arabic_text ?? undefined,
    description: row.description ?? undefined,
    targetCount: Number(row.target_count),
    dailyTarget: row.daily_target !== null ? Number(row.daily_target) : undefined,
    targetDate: row.target_date ? dateKey(row.target_date) : undefined,
    status: row.status,
    isPinned: Boolean(row.is_pinned),
    sortOrder: Number(row.sort_order),
    startedAt: row.started_at,
    completedAt: row.completed_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
  const mappedDaily = daily.rows.map((row) => ({
    trackerId: row.tracker_id,
    entryDate: dateKey(row.entry_date),
    amount: Number(row.amount),
  }));
  const recentMap = new Map();
  for (const row of recent.rows) {
    const list = recentMap.get(row.tracker_id) ?? [];
    list.push(Number(row.amount));
    recentMap.set(row.tracker_id, list);
  }
  const mappedRecent = [...recentMap.entries()].map(([trackerId, amounts]) => ({
    trackerId,
    amounts,
  }));
  const dashboard = {
    trackers: mappedTrackers,
    dailyTotals: mappedDaily,
    recentAmounts: mappedRecent,
  };
  const ids = [...new Set(mappedDaily.map(row=>row.trackerId))];
  const dates = [...new Set(mappedDaily.map(row=>row.entryDate))];
  const packed = {ids, dates, values:mappedDaily.flatMap(row=>[
    ids.indexOf(row.trackerId), dates.indexOf(row.entryDate), row.amount,
  ])};
  const uniqueDates = new Set(mappedDaily.map((row) => row.entryDate)).size;
  const historyPage = await client.query(
    `select id, user_id, tracker_id, amount, entry_date, note, created_at, updated_at
       from progress_entries
      where user_id = $1 and deleted_at is null
      order by entry_date desc, created_at desc, id desc
      limit 51`,
    [user.id],
  );
  console.log(
    JSON.stringify({
      user: user.username_normalized,
      fullHistoryBytes: bytes({ trackers: trackers.rows, entries: entries.rows }),
      historyPageBytes: bytes(historyPage.rows.slice(0, 50)),
      historyPageRows: Math.min(50, historyPage.rowCount),
      dashboardBytes: bytes(dashboard),
      packedBytes: bytes({...dashboard,dailyTotals:packed}),
      packedDailyBytes: bytes(packed),
      trackerBytes: bytes(mappedTrackers),
      dailyBytes: bytes(mappedDaily),
      recentBytes: bytes(mappedRecent),
      trackerCount: mappedTrackers.length,
      entryCount: entries.rowCount,
      dailyRows: mappedDaily.length,
      uniqueDates,
      recentRows: recent.rowCount,
    }),
  );
}

await client.end();
