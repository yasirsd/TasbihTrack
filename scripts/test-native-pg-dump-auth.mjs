#!/usr/bin/env node
// Synthetic test of native pg_dump -W password prompting.
// Uses a disposable local role and database. Never connects to production.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { APP_TABLES, inspectCustomDumpListing } from "./lib/backup-source.mjs";
import { findPgDump, findPgRestore } from "./lib/find-pg-dump.mjs";
import { loadLocalSecrets, LOCAL_DB } from "./lib/local-db.mjs";

if (process.platform !== "win32") {
  throw new Error("The native console password test currently runs on Windows.");
}

const secrets = loadLocalSecrets();
if (!secrets?.password) {
  throw new Error("Local database secrets are missing. Run npm run db:dev first.");
}

const pgDump = findPgDump();
const pgRestore = findPgRestore();
if (!pgDump || !pgRestore) {
  throw new Error("PostgreSQL client tools are missing.");
}

const role = "backup_auth_probe";
const database = "tasbihtrack_authprobe";
const password = `p@ss:w/ord?#[] !%+&*${crypto.randomBytes(4).toString("hex")}`;
const dumpFile = path.join(os.tmpdir(), `1011-native-auth-${process.pid}.dump`);
const injector = path.join(process.cwd(), "scripts", "lib", "inject-pg-dump-password.ps1");

function adminClient(db = "postgres") {
  return new Client({
    host: LOCAL_DB.host,
    port: LOCAL_DB.port,
    user: LOCAL_DB.user,
    password: secrets.password,
    database: db,
  });
}

async function withAdmin(db, fn) {
  const client = adminClient(db);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function setup() {
  await withAdmin("postgres", async (client) => {
    await client.query(`drop database if exists ${database}`);
    await client.query(`drop role if exists ${role}`);
    await client.query(
      `create role ${role} login password '${password.replace(/'/g, "''")}'`,
    );
    await client.query(`create database ${database} owner ${role}`);
  });
  await withAdmin(database, async (client) => {
    for (const table of APP_TABLES) {
      await client.query(`create table public.${table} (id int primary key)`);
      await client.query(`alter table public.${table} owner to ${role}`);
    }
  });
}

async function cleanup() {
  if (fs.existsSync(dumpFile)) fs.unlinkSync(dumpFile);
  await withAdmin("postgres", async (client) => {
    await client.query(`drop database if exists ${database}`);
    await client.query(`drop role if exists ${role}`);
  });
}

function runNativeDump(candidatePassword) {
  if (fs.existsSync(dumpFile)) fs.unlinkSync(dumpFile);
  const env = {
    ...process.env,
    PGSSLMODE: "disable",
    TASBIHTRACK_NATIVE_AUTH_PASSWORD: candidatePassword,
    TASBIHTRACK_NATIVE_PG_DUMP: pgDump.bin,
    TASBIHTRACK_NATIVE_DUMP_FILE: dumpFile,
    TASBIHTRACK_NATIVE_HOST: LOCAL_DB.host,
    TASBIHTRACK_NATIVE_PORT: String(LOCAL_DB.port),
    TASBIHTRACK_NATIVE_USER: role,
    TASBIHTRACK_NATIVE_DATABASE: database,
  };
  delete env.PGPASSWORD;
  delete env.PGPASSFILE;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-File", injector],
    { encoding: "utf8", env },
  );
  delete env.TASBIHTRACK_NATIVE_AUTH_PASSWORD;
  return result;
}

try {
  await setup();

  const rejected = runNativeDump("definitely-wrong-password");
  if (rejected.status === 0) {
    throw new Error("Wrong password unexpectedly succeeded.");
  }
  console.log("native_pg_dump_wrong_password=PASS");

  const accepted = runNativeDump(password);
  if (accepted.status !== 0 || !fs.existsSync(dumpFile)) {
    throw new Error("Native pg_dump -W failed for the special-character password.");
  }
  const listed = spawnSync(pgRestore.bin, ["--list", dumpFile], { encoding: "utf8" });
  if (listed.status !== 0) {
    throw new Error("Could not list the native dump.");
  }
  inspectCustomDumpListing(listed.stdout);
  console.log("native_pg_dump_special_password=PASS");
  console.log("native_pg_dump_listing=PASS");
} finally {
  await cleanup();
}
