#!/usr/bin/env node
// Phase 5E History pagination walk against disposable local fixtures.
// Does not modify tasbihtrack_dev. Drops only the databases it creates.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import {
  LOCAL_DB,
  applyMigrations,
  connectLocal,
  loadLocalSecrets,
} from "./lib/local-db.mjs";

const HISTORY_PAGE_SQL = `
select id, user_id, tracker_id, amount, entry_date, note,
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at
  from progress_entries
 where user_id = $1
   and deleted_at is null
   and ($2::uuid is null or tracker_id = $2)
   and ($3::date is null or entry_date >= $3)
   and ($4::date is null or entry_date <= $4)
   and (
     $5::date is null
     or (entry_date, created_at, id) < ($5::date, $6::timestamptz, $7::uuid)
   )
 order by entry_date desc, created_at desc, id desc
 limit $8
`;

const HISTORY_DAY_TOTALS_SQL = `
select entry_date, sum(amount)::bigint as total, count(*)::int as count
  from progress_entries
 where user_id = $1
   and deleted_at is null
   and ($2::uuid is null or tracker_id = $2)
   and ($3::date is null or entry_date >= $3)
   and ($4::date is null or entry_date <= $4)
   and entry_date = any($5::date[])
 group by entry_date
`;

const HISTORY_SUMMARY_SQL = `
select
  coalesce(sum(amount), 0)::bigint as all_time,
  coalesce(sum(amount) filter (where entry_date = $3::date), 0)::bigint as today,
  coalesce(sum(amount) filter (
    where ($4::date is null or entry_date >= $4)
      and ($5::date is null or entry_date <= $5)
  ), 0)::bigint as range_total
from progress_entries
where user_id = $1
  and deleted_at is null
  and ($2::uuid is null or tracker_id = $2)
`;

const OUT = path.join(".local", "phase5e", "pagination-walk.json");
const PAGE = 50;

function dateKey(value) {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function adminClient(secrets, database = "postgres") {
  return new Client({
    host: LOCAL_DB.host,
    port: LOCAL_DB.port,
    user: LOCAL_DB.user,
    password: secrets.password,
    database,
    ssl: false,
  });
}

async function withDisposable(name, fn) {
  if (!/^p5e_[a-z0-9_]+$/.test(name)) throw new Error("Unexpected disposable database name");
  const secrets = loadLocalSecrets();
  if (!secrets) throw new Error("Local database secrets are missing.");
  const admin = adminClient(secrets);
  await admin.connect();
  await admin.query(`drop database if exists ${name}`);
  await admin.query(`create database ${name}`);
  await admin.end();
  const client = adminClient(secrets, name);
  await client.connect();
  try {
    await applyMigrations(client);
    return await fn(client);
  } finally {
    await client.end();
    const drop = adminClient(secrets);
    await drop.connect();
    await drop.query(`drop database if exists ${name}`);
    await drop.end();
  }
}

async function seed(client, count) {
  const userId = crypto.randomUUID();
  const trackerId = crypto.randomUUID();
  await client.query(
    `insert into users (id, username, username_normalized, password_hash, preferences, first_name, gender)
     values ($1,'p5ewalk','p5ewalk','phase5e-hash','{}'::jsonb,'Walk','prefer_not_to_say')`,
    [userId],
  );
  await client.query(
    `insert into trackers (id, user_id, name, target_count, status) values ($1,$2,'Walk goal',100000,'active')`,
    [trackerId, userId],
  );
  await client.query(
    `insert into progress_entries (id, user_id, tracker_id, amount, entry_date, created_at, updated_at)
     select gen_random_uuid(), $1, $2, 1,
            (date '2024-01-01' + ((g - 1) % 700))::date,
            timestamptz '2024-01-01 10:00:00+00' + (((g - 1) % 17) * interval '1 second'),
            timestamptz '2024-01-01 10:00:00+00' + (((g - 1) % 17) * interval '1 second')
       from generate_series(1, $3) as g`,
    [userId, trackerId, count],
  );
  await client.query("analyze progress_entries");
  return { userId, trackerId };
}

async function page(client, userId, cursor, limit, trackerId = null, fromDate = null, toDate = null) {
  const result = await client.query(HISTORY_PAGE_SQL, [
    userId,
    trackerId,
    fromDate,
    toDate,
    cursor?.entryDate ?? null,
    cursor?.createdAt ?? null,
    cursor?.id ?? null,
    limit,
  ]);
  return result.rows;
}

async function walk(client, userId, trackerId = null) {
  const seen = [];
  let cursor = null;
  let pages = 0;
  let firstBytes = 0;
  let secondBytes = 0;
  for (;;) {
    const rows = await page(client, userId, cursor, PAGE + 1, trackerId);
    const extra = rows.length > PAGE;
    const entries = extra ? rows.slice(0, PAGE) : rows;
    pages += 1;
    const mapped = entries.map((row) => ({
      id: row.id,
      amount: Number(row.amount),
      entryDate: dateKey(row.entry_date),
    }));
    if (pages === 1) firstBytes = Buffer.byteLength(JSON.stringify(mapped), "utf8");
    if (pages === 2) secondBytes = Buffer.byteLength(JSON.stringify(mapped), "utf8");
    for (const row of entries) seen.push(row.id);
    if (!extra || !entries.length) break;
    const last = entries.at(-1);
    cursor = {
      entryDate: dateKey(last.entry_date),
      createdAt: String(last.created_at),
      id: last.id,
    };
  }
  return { seen, pages, firstBytes, secondBytes };
}

async function verifyFixture(label, count) {
  return withDisposable(`p5e_hist_${count}`, async (client) => {
    const { userId, trackerId } = await seed(client, count);
    const sql = await client.query(
      `select id, amount, entry_date, created_at
         from progress_entries
        where user_id = $1 and deleted_at is null
        order by entry_date desc, created_at desc, id desc`,
      [userId],
    );
    const walked = await walk(client, userId);
    const sqlIds = sql.rows.map((row) => row.id);
    const walkedSet = new Set(walked.seen);
    const sqlSet = new Set(sqlIds);
    const missing = sqlIds.filter((id) => !walkedSet.has(id));
    const extra = walked.seen.filter((id) => !sqlSet.has(id));
    const duplicates = walked.seen.length - walkedSet.size;
    const sqlTotal = sql.rows.reduce((sum, row) => sum + Number(row.amount), 0);
    const summary = await client.query(HISTORY_SUMMARY_SQL, [userId, null, "2026-12-31", "2024-01-01", "2026-12-31"]);
    const sameDate = await client.query(
      `select entry_date, count(*)::int as n
         from progress_entries
        where user_id = $1
        group by entry_date
        having count(*) > $2
        order by count(*) desc
        limit 1`,
      [userId, PAGE],
    );
    let sameDateWalk = null;
    if (sameDate.rows[0]) {
      const day = dateKey(sameDate.rows[0].entry_date);
      const dayWalk = [];
      let cursor = null;
      for (;;) {
        const rows = await page(client, userId, cursor, PAGE + 1, null, day, day);
        const extraRows = rows.length > PAGE;
        const entries = extraRows ? rows.slice(0, PAGE) : rows;
        dayWalk.push(...entries.map((row) => row.id));
        if (!extraRows || !entries.length) break;
        const last = entries.at(-1);
        cursor = {
          entryDate: dateKey(last.entry_date),
          createdAt: String(last.created_at),
          id: last.id,
        };
      }
      const daySql = sql.rows.filter((row) => dateKey(row.entry_date) === day).map((row) => row.id);
      sameDateWalk = {
        date: day,
        sqlCount: daySql.length,
        walked: dayWalk.length,
        duplicates: dayWalk.length - new Set(dayWalk).size,
        match: dayWalk.join() === daySql.join(),
      };
    }
    const first = await page(client, userId, null, PAGE + 1);
    const firstEntries = first.slice(0, PAGE);
    const concurrentId = crypto.randomUUID();
    await client.query(
      `insert into progress_entries (id, user_id, tracker_id, amount, entry_date, created_at, updated_at)
       values ($1,$2,$3,9, current_date, now(), now())`,
      [concurrentId, userId, trackerId],
    );
    const last = firstEntries.at(-1);
    const second = await page(client, userId, {
      entryDate: dateKey(last.entry_date),
      createdAt: String(last.created_at),
      id: last.id,
    }, PAGE + 1);
    const continued = [...firstEntries, ...second.slice(0, PAGE)].map((row) => row.id);
    const dates = [...new Set(firstEntries.map((row) => dateKey(row.entry_date)))];
    const totals = await client.query(HISTORY_DAY_TOTALS_SQL, [userId, null, null, null, dates]);
    return {
      label,
      count,
      pages: walked.pages,
      walked: walked.seen.length,
      sqlCount: sqlIds.length,
      duplicates,
      missing: missing.length,
      extra: extra.length,
      orderMatch: walked.seen.join() === sqlIds.join(),
      sqlTotal,
      summaryAllTime: Number(summary.rows[0].all_time),
      firstBytes: walked.firstBytes,
      secondBytes: walked.secondBytes,
      sameDateWalk,
      concurrent: {
        insertedNewer: concurrentId,
        continuedHasDuplicate: continued.length !== new Set(continued).size,
        continuedIncludesNewer: continued.includes(concurrentId),
        firstPageUnchanged: firstEntries.every((row, i) => row.id === sqlIds[i]),
      },
      dayTotals: totals.rowCount,
      pass:
        duplicates === 0 &&
        missing.length === 0 &&
        extra.length === 0 &&
        walked.seen.join() === sqlIds.join() &&
        Number(summary.rows[0].all_time) === sqlTotal &&
        (!sameDateWalk || (sameDateWalk.match && sameDateWalk.duplicates === 0)),
    };
  });
}

async function walkDevAccount(username) {
  const client = await connectLocal();
  try {
    const user = await client.query(
      `select id from users where username_normalized = $1`,
      [username],
    );
    if (!user.rows[0]) throw new Error(`Missing ${username}`);
    const userId = user.rows[0].id;
    const sql = await client.query(
      `select id from progress_entries
        where user_id = $1 and deleted_at is null
        order by entry_date desc, created_at desc, id desc`,
      [userId],
    );
    const walked = await walk(client, userId);
    const sqlIds = sql.rows.map((row) => row.id);
    return {
      username,
      sqlCount: sqlIds.length,
      walked: walked.seen.length,
      pages: walked.pages,
      duplicates: walked.seen.length - new Set(walked.seen).size,
      orderMatch: walked.seen.join() === sqlIds.join(),
      firstBytes: walked.firstBytes,
      secondBytes: walked.secondBytes,
      pass:
        walked.seen.length === sqlIds.length &&
        walked.seen.join() === sqlIds.join(),
    };
  } finally {
    await client.end();
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  fixtures: [],
  development: [],
};
report.fixtures.push(await verifyFixture("50k", 50000));
report.fixtures.push(await verifyFixture("100k", 100000));
report.development.push(await walkDevAccount("bench_small"));
report.development.push(await walkDevAccount("bench_medium"));
report.development.push(await walkDevAccount("bench_large"));
report.pass = [...report.fixtures, ...report.development].every((row) => row.pass);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ pass: report.pass, fixtures: report.fixtures.map((row) => ({ label: row.label, pass: row.pass, pages: row.pages, walked: row.walked })), development: report.development }, null, 2));
if (!report.pass) process.exit(1);
