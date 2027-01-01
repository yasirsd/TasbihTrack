#!/usr/bin/env node
// Reproducible local benchmarks.
// Calculation timings always run. Database timings run only against the
// isolated local database. These numbers are not production measurements.
//
// Usage: npm run benchmark

import { prepareLocal } from "./lib/phase3-local.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import bcrypt from "bcryptjs";
import {
  assertNotProductionUrl,
  connectLocal,
  isClusterRunning,
  loadDevelopmentEnv,
  localDatabaseUrl,
} from "./lib/local-db.mjs";
import {
  DATASET_SPECS,
  SYNTHETIC_PASSWORD,
  buildSyntheticDataset,
  datasetPayloadBytes,
} from "./lib/synthetic-data.mjs";

function time(label, fn) {
  const start = performance.now();
  const result = fn();
  const ms = performance.now() - start;
  return { label, ms, result };
}

function computeStats(tracker, entries) {
  const own = entries.filter((entry) => entry.trackerKey === tracker.key);
  let total = 0;
  const days = new Map();
  for (const entry of own) {
    total += entry.amount;
    days.set(entry.entryDate, (days.get(entry.entryDate) ?? 0) + entry.amount);
  }
  return { total, days: days.size, remaining: Math.max(0, tracker.targetCount - total) };
}

function insightsBuckets(entries) {
  const map = new Map();
  for (const entry of entries) {
    map.set(entry.entryDate, (map.get(entry.entryDate) ?? 0) + entry.amount);
  }
  return map.size;
}

function runCalculationBenchmarks() {
  const rows = [];
  for (const size of ["small", "medium", "large"]) {
    const dataset = buildSyntheticDataset(size);
    const payload = datasetPayloadBytes(dataset);
    const stats = time(`${size} tracker calculations`, () =>
      dataset.trackers.map((tracker) => computeStats(tracker, dataset.entries)),
    );
    const insights = time(`${size} insights aggregation`, () => insightsBuckets(dataset.entries));
    rows.push({
      size,
      trackers: DATASET_SPECS[size].trackers,
      entries: DATASET_SPECS[size].entries,
      payloadBytes: payload,
      calculationMs: Number(stats.ms.toFixed(2)),
      insightsMs: Number(insights.ms.toFixed(2)),
    });
  }
  return rows;
}

async function timeQuery(client, sql, params = []) {
  const start = performance.now();
  const result = await client.query(sql, params);
  return { ms: performance.now() - start, rowCount: result.rowCount, rows: result.rows };
}

async function runDatabaseBenchmarks() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "benchmark");
  const client = await connectLocal();
  const users = await client.query(
    "select id, username_normalized from users where username_normalized like 'bench_%' order by username_normalized",
  );
  const results = [];
  for (const user of users.rows) {
    const login = await timeQuery(
      client,
      `select id, username, password_hash, preferences, first_name, last_name, gender, avatar_config, created_at, updated_at
         from users where username_normalized = $1 limit 1`,
      [user.username_normalized],
    );
    const session = await timeQuery(
      client,
      `select s.id, s.user_id, s.expires_at,
              u.id as u_id, u.username,
              u.preferences, u.created_at as u_created_at, u.updated_at as u_updated_at,
              u.first_name, u.last_name, u.gender, u.avatar_config
         from sessions s
         join users u on u.id = s.user_id
        where s.user_id = $1
          and s.expires_at > now()
        limit 1`,
      [user.id],
    );
    const trackers = await timeQuery(
      client,
      `select * from trackers where user_id = $1 and deleted_at is null
        order by is_pinned desc, sort_order asc, created_at asc`,
      [user.id],
    );
    const entries = await timeQuery(
      client,
      `select * from progress_entries where user_id = $1 and deleted_at is null
        order by entry_date desc, created_at desc`,
      [user.id],
    );
    const historyPage = await timeQuery(
      client,
      `select id, user_id, tracker_id, amount, entry_date, note, created_at, updated_at
         from progress_entries
        where user_id = $1 and deleted_at is null
        order by entry_date desc, created_at desc, id desc
        limit 51`,
      [user.id],
    );
    const history = await timeQuery(
      client,
      `select entry_date, sum(amount)::bigint as total
         from progress_entries
        where user_id = $1 and deleted_at is null
        group by entry_date
        order by entry_date desc`,
      [user.id],
    );
    const firstTracker = trackers.rows[0];
    const detail = firstTracker
      ? await timeQuery(
          client,
          `select * from tracker_events where tracker_id = $1 and user_id = $2 order by occurred_at asc`,
          [firstTracker.id, user.id],
        )
      : { ms: 0, rowCount: 0 };
    const payloadBytes = Buffer.byteLength(
      JSON.stringify({ trackers: trackers.rows, entries: entries.rows }),
      "utf8",
    );
    const daily = await timeQuery(
      client,
      `select tracker_id, entry_date, sum(amount)::bigint as amount
         from progress_entries
        where user_id = $1 and deleted_at is null
        group by tracker_id, entry_date
        order by entry_date desc`,
      [user.id],
    );
    const recent = await timeQuery(
      client,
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
    const summaryBytes = Buffer.byteLength(
      JSON.stringify({
        trackers: trackers.rows,
        dailyTotals: daily.rows,
        recentAmounts: recent.rows,
      }),
      "utf8",
    );
    results.push({
      user: user.username_normalized,
      loginLookupMs: Number(login.ms.toFixed(2)),
      sessionLookupMs: Number(session.ms.toFixed(2)),
      dashboardTrackersMs: Number(trackers.ms.toFixed(2)),
      dashboardEntriesMs: Number(entries.ms.toFixed(2)),
      dashboardDailyMs: Number(daily.ms.toFixed(2)),
      dashboardRecentMs: Number(recent.ms.toFixed(2)),
      historyMs: Number(history.ms.toFixed(2)),
      historyPageMs: Number(historyPage.ms.toFixed(2)),
      historyPageRows: historyPage.rowCount,
      legacyFullHistoryRows: entries.rowCount,
      trackerDetailMs: Number(detail.ms.toFixed(2)),
      trackerCount: trackers.rowCount,
      entryCount: entries.rowCount,
      dailyCount: daily.rowCount,
      payloadBytes,
      summaryBytes,
      queryCountForDashboard: 3,
    });
  }
  await client.end();
  return results;
}

async function measureLoginHash() {
  const client = await connectLocal();
  const row = await client.query(
    "select password_hash from users where username_normalized = $1",
    ["bench_small"],
  );
  await client.end();
  const start = performance.now();
  const ok = await bcrypt.compare(SYNTHETIC_PASSWORD, row.rows[0].password_hash);
  return { ok, ms: Number((performance.now() - start).toFixed(2)) };
}

async function measureAddProgress() {
  const client = await connectLocal();
  const user = await client.query(
    "select id from users where username_normalized = $1",
    ["bench_small"],
  );
  const tracker = await client.query(
    "select id from trackers where user_id = $1 and deleted_at is null order by sort_order asc limit 1",
    [user.rows[0].id],
  );
  const start = performance.now();
  await client.query("begin");
  await client.query(
    "select * from trackers where id = $1 and user_id = $2 and deleted_at is null for update",
    [tracker.rows[0].id, user.rows[0].id],
  );
  await client.query(
    `insert into progress_entries (user_id, tracker_id, amount, entry_date, note)
     values ($1,$2,1,current_date,'benchmark')`,
    [user.rows[0].id, tracker.rows[0].id],
  );
  await client.query("rollback");
  const ms = Number((performance.now() - start).toFixed(2));

  await client.end();
  return ms;
}

async function waitForHttp(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 307 || res.status === 302) return;
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Local Next.js server did not become ready.");
}

async function runHttpBenchmarks() {
  if (!fs.existsSync(".next")) {
    return { skipped: true, reason: "production build missing" };
  }
  loadDevelopmentEnv();
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3011"], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "ignore",
    shell: false,
    windowsHide: true,
  });
  try {
    await waitForHttp("http://127.0.0.1:3011/");
    const homeStart = performance.now();
    const home = await fetch("http://127.0.0.1:3011/");
    const homeMs = Number((performance.now() - homeStart).toFixed(2));

    const client = await connectLocal();
    const user = await client.query(
      "select id from users where username_normalized = $1",
      ["bench_large"],
    );
    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = crypto
      .createHmac("sha256", process.env.SESSION_SECRET)
      .update(token)
      .digest("hex");
    await client.query(
      `insert into sessions (user_id, token_hash, expires_at)
       values ($1,$2, now() + interval '1 day')`,
      [user.rows[0].id, tokenHash],
    );
    await client.end();

    const dashStart = performance.now();
    const dash = await fetch("http://127.0.0.1:3011/app/dashboard", {
      headers: { cookie: `tt_sid=${token}` },
    });
    const dashMs = Number((performance.now() - dashStart).toFixed(2));
    const dashBytes = Buffer.byteLength(await dash.text(), "utf8");
    return {
      skipped: false,
      homeStatus: home.status,
      homeMs,
      dashboardStatus: dash.status,
      dashboardHtmlMs: dashMs,
      dashboardHtmlBytes: dashBytes,
    };
  } finally {
    child.kill();
  }
}

async function main() {
  await prepareLocal(3011);
  console.log("1011 Tracker local benchmarks");
  console.log("These measurements are local/isolated. They are not production timings.");
  const calculations = runCalculationBenchmarks();
  console.log("Calculation benchmarks:");
  for (const row of calculations) {
    console.log(
      `${row.size}: trackers=${row.trackers} entries=${row.entries} payload=${row.payloadBytes}B calc=${row.calculationMs}ms insights=${row.insightsMs}ms`,
    );
  }

  if (!isClusterRunning()) {
    console.log("Isolated database is not running. Database timings were skipped.");
    console.log("Start it with npm run db:dev && npm run db:seed, then re-run npm run benchmark.");
    return;
  }

  const db = await runDatabaseBenchmarks();
  console.log("Isolated database benchmarks:");
  for (const row of db) {
    console.log(
      `${row.user}: login=${row.loginLookupMs}ms session=${row.sessionLookupMs}ms dashboardFull=${(row.dashboardTrackersMs + row.dashboardEntriesMs).toFixed(2)}ms dashboardDaily=${row.dashboardDailyMs}ms dashboardRecent=${row.dashboardRecentMs}ms detail=${row.trackerDetailMs}ms historyPage=${row.historyPageMs}ms/${row.historyPageRows}rows legacyFullHistory=${row.historyMs}ms/${row.legacyFullHistoryRows}rows queries=${row.queryCountForDashboard} payload=${row.payloadBytes}B unpackedRawSummary=${row.summaryBytes}B entries=${row.entryCount} dailyRows=${row.dailyCount}`,
    );
  }

  const login = await measureLoginHash();
  const addMs = await measureAddProgress();
  console.log(`Synthetic login bcrypt compare: ok=${login.ok} ${login.ms}ms`);
  console.log(`Synthetic add-progress transaction: ${addMs}ms`);
  console.log("Session lookups per authenticated action remain 1 requireUser() call; dashboard currently performs multiple independent HTTP/session lookups.");
  console.log("Dashboard startup now uses compact daily totals. History and tracker detail load bounded pages. The unbounded entry query remains only as a labelled legacy reference.");

  try {
    const http = await runHttpBenchmarks();
    if (http.skipped) {
      console.log(`HTTP benchmarks skipped: ${http.reason}`);
    } else {
      console.log(
        `Local HTTP: home=${http.homeMs}ms status=${http.homeStatus} dashboardHtml=${http.dashboardHtmlMs}ms status=${http.dashboardStatus} bytes=${http.dashboardHtmlBytes}`,
      );
      console.log("Dashboard HTML timing is not client time-to-usable-data; tracker data still loads after hydration.");
    }
  } catch (err) {
    console.log(`HTTP benchmarks skipped: ${err.message}`);
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
