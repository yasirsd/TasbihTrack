#!/usr/bin/env node
// Owner-operated encrypted backup.
// Default / this phase: isolated local synthetic database only.
// Production dumps are never taken by the agent. The owner may later run:
//   npm run db:backup -- --owner-production
//
// Passwords are entered interactively and never accepted as command arguments.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LOCAL_DB,
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  loadLocalSecrets,
  localDatabaseUrl,
} from "./lib/local-db.mjs";
import { encryptFile, verifyEncryptedArchive } from "./lib/backup-crypto.mjs";
import { findPgDump, parseServerMajor } from "./lib/find-pg-dump.mjs";
import { readHidden } from "./lib/hidden-input.mjs";

const APP_TABLES = [
  "users",
  "sessions",
  "login_attempts",
  "trackers",
  "progress_entries",
  "tracker_events",
];

function backupDir() {
  return path.join(os.homedir(), "1011-backups");
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

async function writeCopyDump(client, outfile) {
  const chunks = [
    "-- 1011 Tracker logical dump (COPY fallback because pg_dump was not found)\n",
    "begin;\n",
  ];
  for (const table of APP_TABLES) {
    const cols = await client.query(
      `select column_name
         from information_schema.columns
        where table_schema = 'public' and table_name = $1
        order by ordinal_position`,
      [table],
    );
    const columnList = cols.rows.map((row) => row.column_name).join(", ");
    chunks.push(`truncate public.${table} cascade;\n`);
    // Preserve PostgreSQL dates and timestamp precision (no JS timezone conversion).
    const data = await client.query({
      text: `select ${columnList} from public.${table}`,
      types: { getTypeParser: () => value => value },
    });
    chunks.push(`-- ${table} rows: ${data.rowCount}\n`);
    for (const row of data.rows) {
      const values = cols.rows.map((col) => sqlLiteral(row[col.column_name]));
      chunks.push(
        `insert into public.${table} (${columnList}) values (${values.join(", ")});\n`,
      );
    }
  }
  chunks.push("commit;\n");
  fs.writeFileSync(outfile, chunks.join(""), "utf8");
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (typeof value === "object") {
    return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function resolvePassphrase(testMode) {
  if (testMode) {
    const fromEnv = process.env.TASBIHTRACK_BACKUP_PASSPHRASE;
    if (!fromEnv) {
      throw new Error("Test backups require TASBIHTRACK_BACKUP_PASSPHRASE.");
    }
    return fromEnv;
  }
  const first = await readHidden("Backup passphrase (not stored with the archive): ");
  const second = await readHidden("Confirm backup passphrase: ");
  if (first !== second) throw new Error("Passphrases did not match.");
  return first;
}

async function main() {
  if (process.argv.includes("--owner-production")) {
    throw new Error(
      "Production backup is owner-operated and was not run in this phase. Use the isolated local database.",
    );
  }

  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "db:backup");

  const testMode = process.argv.includes("--test");
  const passphrase = await resolvePassphrase(testMode);
  const client = await connectLocal();
  const version = await client.query("select version() as v");
  const serverMajor = parseServerMajor(version.rows[0].v);
  const pgDump = findPgDump();

  const dir = testMode ? path.resolve(".local", "backups") : backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const base = `1011-local-${stamp()}`;
  const encryptedPath = path.join(dir, `${base}.dump.enc`);
  if (fs.existsSync(encryptedPath)) {
    throw new Error("Refusing to overwrite an existing backup file.");
  }

  const tmpPlain = path.join(dir, `${base}.plain.tmp`);
  let method = "copy-fallback";
  try {
    if (pgDump) {
      if (pgDump.major && serverMajor && pgDump.major < serverMajor) {
        throw new Error(
          `pg_dump major version ${pgDump.major} is older than server major version ${serverMajor}.`,
        );
      }
      const secrets = loadLocalSecrets();
      if (!secrets?.password) {
        throw new Error("Local database secrets are missing. Run npm run db:dev first.");
      }
      const dump = spawnSync(
        pgDump.bin,
        [
          "--format=custom",
          "--no-owner",
          "--no-acl",
          "--file",
          tmpPlain,
          "--host",
          LOCAL_DB.host,
          "--port",
          String(LOCAL_DB.port),
          "--username",
          LOCAL_DB.user,
          "--dbname",
          LOCAL_DB.database,
        ],
        {
          encoding: "utf8",
          env: { ...process.env, PGPASSWORD: secrets.password },
        },
      );
      if (dump.status !== 0) {
        throw new Error("pg_dump failed.");
      }
      method = "pg_dump-custom";
    } else {
      await client.query("begin isolation level repeatable read read only");
      await writeCopyDump(client, tmpPlain);
      await client.query("commit");
    }

    encryptFile(tmpPlain, encryptedPath, passphrase);
    verifyEncryptedArchive(encryptedPath, passphrase);
    fs.unlinkSync(tmpPlain);
  } catch (err) {
    if (fs.existsSync(tmpPlain)) fs.unlinkSync(tmpPlain);
    if (fs.existsSync(encryptedPath)) fs.unlinkSync(encryptedPath);
    throw err;
  } finally {
    await client.end();
  }

  console.log("Encrypted backup succeeded.");
  console.log(`Method: ${method}`);
  console.log(`Archive: ${encryptedPath}`);
  console.log("The passphrase is not stored with the archive.");
  console.log("Archive integrity was verified. This is not a restoration test.");
  if (!pgDump) {
    console.log(
      "pg_dump was not found. Shortest client-tools install: install PostgreSQL for Windows and select Command Line Tools only, then re-run npm run db:backup.",
    );
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
