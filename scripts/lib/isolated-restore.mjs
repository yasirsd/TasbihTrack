import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { findPgRestore } from "./find-pg-dump.mjs";
import {
  LOCAL_DB,
  applyMigrations,
  loadLocalSecrets,
} from "./local-db.mjs";
import {
  inspectBackupSource,
  isBlockingRestoreFailure,
  redactSecrets,
} from "./backup-source.mjs";

function isCustomDump(plaintext) {
  return plaintext.subarray(0, 5).toString("utf8") === "PGDMP";
}

async function withDisposableDatabase(run) {
  const secrets = loadLocalSecrets();
  if (!secrets) throw new Error("Local database secrets are missing.");
  const admin = new Client({
    host: LOCAL_DB.host,
    port: LOCAL_DB.port,
    user: LOCAL_DB.user,
    password: secrets.password,
    database: "postgres",
    ssl: false,
  });
  await admin.connect();
  const database = "tasbihtrack_restore_" + process.pid + "_" + Date.now();
  if (database === LOCAL_DB.database) {
    throw new Error("Refusing to restore into the development database.");
  }
  await admin.query("create database " + database);
  await admin.end();

  const client = new Client({
    host: LOCAL_DB.host,
    port: LOCAL_DB.port,
    user: LOCAL_DB.user,
    password: secrets.password,
    database,
    ssl: false,
  });
  await client.connect();
  try {
    return await run(client, database, secrets);
  } finally {
    await client.end();
    const cleanup = new Client({
      host: LOCAL_DB.host,
      port: LOCAL_DB.port,
      user: LOCAL_DB.user,
      password: secrets.password,
      database: "postgres",
      ssl: false,
    });
    await cleanup.connect();
    try {
      await cleanup.query("drop database " + database);
    } finally {
      await cleanup.end();
    }
  }
}

async function validateRestored(client) {
  const identity = await inspectBackupSource(client);
  const summarySql = fs.readFileSync(
    path.join(process.cwd(), "docs", "sql", "verify-schema-summary.sql"),
    "utf8",
  );
  await client.query("begin read only");
  let summary;
  try {
    summary = await client.query(summarySql);
  } finally {
    await client.query("rollback");
  }
  const failed = summary.rows.filter((row) => isBlockingRestoreFailure(row));
  const avatarCheck = summary.rows.find((row) => Number(row["Check ID"]) === 11);
  const orphans = await client.query(`
    select
      (select count(*)::int from trackers t left join users u on u.id = t.user_id where u.id is null) as trackers_without_user,
      (select count(*)::int from progress_entries p left join users u on u.id = p.user_id where u.id is null) as entries_without_user,
      (select count(*)::int from progress_entries p left join trackers t on t.id = p.tracker_id and t.user_id = p.user_id where t.id is null) as entries_without_tracker,
      (select count(*)::int from tracker_events e left join users u on u.id = e.user_id where u.id is null) as events_without_user,
      (select count(*)::int from tracker_events e left join trackers t on t.id = e.tracker_id and t.user_id = e.user_id where t.id is null) as events_without_tracker,
      (select count(*)::int from sessions s left join users u on u.id = s.user_id where u.id is null) as sessions_without_user
  `);
  const orphanTotal = Object.values(orphans.rows[0]).reduce((sum, value) => sum + Number(value), 0);
  if (failed.length > 0) {
    throw new Error(
      `Restored schema checks failed: ${failed.map((row) => row["Check ID"]).join(", ")}.`,
    );
  }
  if (orphanTotal > 0) {
    throw new Error("Restored foreign-key relationships are incomplete.");
  }
  return {
    identity,
    summary: summary.rows,
    orphans: orphans.rows[0],
    avatarCheck,
  };
}

async function restoreCopyDump(client, plaintext) {
  await applyMigrations(client);
  const text = plaintext.toString("utf8");
  if (!text.startsWith("-- 1011 Tracker logical dump")) {
    throw new Error("The archive is not a COPY fallback dump.");
  }
  await client.query(text);
}

async function restoreCustomDump(client, database, plaintext, secrets) {
  const pgRestore = findPgRestore();
  if (!pgRestore) {
    throw new Error(
      "This archive is a pg_dump custom file. Restore requires pg_restore.",
    );
  }
  if (database === LOCAL_DB.database) {
    throw new Error("Refusing to restore into the development database.");
  }
  await client.query("drop schema if exists public cascade");
  const tmpPlain = path.join(os.tmpdir(), `1011-restore-${process.pid}-${Date.now()}.dump`);
  fs.writeFileSync(tmpPlain, plaintext);
  try {
    const restore = spawnSync(
      pgRestore.bin,
      [
        "--no-owner",
        "--no-acl",
        "--exit-on-error",
        "--host",
        LOCAL_DB.host,
        "--port",
        String(LOCAL_DB.port),
        "--username",
        LOCAL_DB.user,
        "--dbname",
        database,
        tmpPlain,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: secrets.password, PGSSLMODE: "disable" },
      },
    );
    if (restore.status !== 0) {
      throw new Error(
        `pg_restore failed. ${redactSecrets(restore.stderr || restore.stdout, [secrets.password])}`,
      );
    }
  } finally {
    if (fs.existsSync(tmpPlain)) fs.unlinkSync(tmpPlain);
  }
}

export async function restorePlaintextIsolated(plaintext) {
  return withDisposableDatabase(async (client, database, secrets) => {
    if (isCustomDump(plaintext)) {
      await restoreCustomDump(client, database, plaintext, secrets);
    } else {
      await restoreCopyDump(client, plaintext);
    }
    return validateRestored(client);
  });
}

export function formatRestoreReport(restored) {
  const counts = restored.identity.counts;
  const lines = [
    "Isolated restoration test: PASS",
    `Restored aggregate counts: users=${counts.users} trackers=${counts.trackers} entries=${counts.entries} events=${counts.events}`,
  ];
  if (restored.avatarCheck) {
    lines.push(
      `Avatar leftover check: ${restored.avatarCheck.Status}. ${restored.avatarCheck.Explanation}`,
    );
    if (restored.avatarCheck.Status === "FAIL") {
      lines.push(
        "Avatar leftovers are deferred. Runtime sanitizes invalid configs and does not block restore verification.",
      );
    }
  }
  lines.push("The disposable restore database was dropped. tasbihtrack_dev was not modified.");
  return lines.join("\n");
}
