#!/usr/bin/env node
// Verify backup and isolated restore against pre-0006 and current recovery schemas.
// Uses disposable databases on the isolated local cluster only.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { LOCAL_DB, loadLocalSecrets } from "./lib/local-db.mjs";
import { findPgDump, findPgRestore } from "./lib/find-pg-dump.mjs";
import {
  inspectBackupSource,
  inspectCustomDumpListing,
} from "./lib/backup-source.mjs";
import { decryptFile, encryptFile } from "./lib/backup-crypto.mjs";
import { restorePlaintextIsolated } from "./lib/isolated-restore.mjs";

function migrationFiles() {
  return fs
    .readdirSync(path.join(process.cwd(), "supabase", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

async function withAdmin(run) {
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
  try {
    return await run(admin, secrets);
  } finally {
    await admin.end();
  }
}

async function withDisposable(name, secrets, run) {
  if (name === LOCAL_DB.database) {
    throw new Error("Refusing to use the development database.");
  }
  await withAdmin(async (admin) => {
    await admin.query(`drop database if exists ${name}`);
    await admin.query(`create database ${name}`);
  });
  const client = new Client({
    host: LOCAL_DB.host,
    port: LOCAL_DB.port,
    user: LOCAL_DB.user,
    password: secrets.password,
    database: name,
    ssl: false,
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
    await withAdmin(async (admin) => {
      await admin.query(`drop database if exists ${name}`);
    });
  }
}

async function applyNamedMigrations(client, files) {
  const dir = path.join(process.cwd(), "supabase", "migrations");
  for (const file of files) {
    await client.query(fs.readFileSync(path.join(dir, file), "utf8"));
  }
}

async function seedSynthetic(client) {
  await client.query(
    `insert into users (username, username_normalized, password_hash, preferences)
     values ('compat_user', 'compat_user', 'synthetic-hash', '{}'::jsonb)`,
  );
}

function dumpDatabase({ pgDump, secrets, database, outfile }) {
  const dump = spawnSync(
    pgDump.bin,
    [
      "--format=custom",
      "--schema=public",
      "--no-owner",
      "--no-acl",
      "--no-password",
      "--file",
      outfile,
      "--host",
      LOCAL_DB.host,
      "--port",
      String(LOCAL_DB.port),
      "--username",
      LOCAL_DB.user,
      "--dbname",
      database,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, PGPASSWORD: secrets.password, PGSSLMODE: "disable" },
    },
  );
  if (dump.status !== 0) {
    throw new Error("Disposable pg_dump failed.");
  }
}

async function backupAndRestore({ label, files, secrets, pgDump, pgRestore }) {
  const database = `tasbihtrack_compat_${label}_${process.pid}`;
  return withDisposable(database, secrets, async (client) => {
    await applyNamedMigrations(client, files);
    await applyNamedMigrations(client, files);
    await seedSynthetic(client);
    const identity = await inspectBackupSource(client);
    const tmpDump = path.join(os.tmpdir(), `1011-compat-${label}-${process.pid}.dump`);
    const tmpEnc = path.join(os.tmpdir(), `1011-compat-${label}-${process.pid}.dump.enc`);
    dumpDatabase({ pgDump, secrets, database, outfile: tmpDump });
    const listing = spawnSync(pgRestore.bin, ["--list", tmpDump], { encoding: "utf8" });
    if (listing.status !== 0) throw new Error("Could not list the disposable dump.");
    const inspected = inspectCustomDumpListing(listing.stdout);
    if (inspected.schema !== identity.schema) {
      throw new Error(`${label}: dump schema ${inspected.schema} did not match source ${identity.schema}.`);
    }
    const passphrase = crypto.randomBytes(24).toString("base64url");
    encryptFile(tmpDump, tmpEnc, passphrase);
    const plaintext = decryptFile(tmpEnc, passphrase);
    const restored = await restorePlaintextIsolated(plaintext);
    fs.unlinkSync(tmpDump);
    fs.unlinkSync(tmpEnc);
    return {
      label,
      schema: identity.schema,
      tables: inspected.tables.length,
      users: restored.identity.counts.users,
    };
  });
}

async function main() {
  const secrets = loadLocalSecrets();
  if (!secrets) throw new Error("Local database secrets are missing.");
  const pgDump = findPgDump();
  const pgRestore = findPgRestore();
  if (!pgDump || !pgRestore) {
    throw new Error("pg_dump and pg_restore are required for this compatibility check.");
  }
  const files = migrationFiles();
  const pre = files.filter((name) => name < "0006");
  const post = files;
  const before = await backupAndRestore({
    label: "pre0006",
    files: pre,
    secrets,
    pgDump,
    pgRestore,
  });
  const after = await backupAndRestore({
    label: "post0007",
    files: post,
    secrets,
    pgDump,
    pgRestore,
  });
  console.log(
    `pre-0006 backup/restore: PASS schema=${before.schema} tables=${before.tables} users=${before.users}`,
  );
  console.log(
    `post-0007 backup/restore: PASS schema=${after.schema} tables=${after.tables} users=${after.users}`,
  );
  console.log("Historical 0001-0007 migrations re-applied twice on each disposable source.");
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
