#!/usr/bin/env node
// Verify encrypted backup archive integrity.
// Usage: npm run db:backup:verify -- --file <path>
// Optional restoration test against a throwaway local database:
//   npm run db:backup:verify -- --file <path> --restore-local
//
// Archive integrity is not the same as a successful restoration test.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { decryptFile, verifyEncryptedArchive } from "./lib/backup-crypto.mjs";
import { readHidden } from "./lib/hidden-input.mjs";
import {
  LOCAL_DB,
  applyMigrations,
  loadLocalSecrets,
} from "./lib/local-db.mjs";

function argValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx < 0) return null;
  return process.argv[idx + 1] ?? null;
}

function latestArchive() {
  const dir = process.argv.includes("--test") ? path.resolve(".local","backups") : path.join(os.homedir(), "1011-backups");
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".dump.enc"))
    .map((name) => path.join(dir, name))
    .sort();
  return files.at(-1) ?? null;
}

async function restoreLocal(plaintext) {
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
    await applyMigrations(client);
    const text = plaintext.toString("utf8");
    if (text.startsWith("-- 1011 Tracker logical dump")) {
      await client.query(text);
    } else {
      throw new Error(
        "This archive is a pg_dump custom file. Restore it with pg_restore into an isolated database. Archive integrity already passed.",
      );
    }
    const counts = await client.query(`
      select
        (select count(*)::int from users) as users,
        (select count(*)::int from trackers) as trackers,
        (select count(*)::int from progress_entries) as entries,
        (select count(*)::int from tracker_events) as events
    `);
    return counts.rows[0];
  } finally {
    await client.end();
    const cleanup = new Client({
      host: LOCAL_DB.host, port: LOCAL_DB.port, user: LOCAL_DB.user,
      password: secrets.password, database: "postgres", ssl: false,
    });
    await cleanup.connect();
    try {
      await cleanup.query("drop database " + database);
    } finally {
      await cleanup.end();
    }
  }
}

async function main() {
  const file = argValue("--file") ?? latestArchive();
  if (!file || !fs.existsSync(file)) {
    throw new Error("No encrypted backup archive found.");
  }
  const testMode = process.argv.includes("--test");
  const passphrase = testMode
    ? process.env.TASBIHTRACK_BACKUP_PASSPHRASE
    : await readHidden("Backup passphrase: ");
  if (!passphrase) throw new Error("Backup passphrase is required.");

  const integrity = verifyEncryptedArchive(file, passphrase);
  console.log("Archive integrity: PASS");
  console.log(`Authenticated bytes: ${integrity.bytes}`);
  console.log("This check does not prove that a database restore will succeed.");

  if (process.argv.includes("--restore-local")) {
    const plaintext = decryptFile(file, passphrase);
    const counts = await restoreLocal(plaintext);
    console.log("Local restoration test: PASS");
    console.log(
      `Restored aggregate counts: users=${counts.users} trackers=${counts.trackers} entries=${counts.entries} events=${counts.events}`,
    );
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
