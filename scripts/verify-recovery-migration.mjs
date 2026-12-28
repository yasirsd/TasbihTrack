#!/usr/bin/env node
// Rehearse the production recovery migration order on a disposable local database.

import fs from "node:fs";
import path from "node:path";
import { connectLocal } from "./lib/local-db.mjs";

const dir = path.join(process.cwd(), "supabase", "migrations");
const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
const preflight = fs.readFileSync(path.join(process.cwd(), "docs/sql/verify-recovery-migration.sql"), "utf8");
const summary = fs.readFileSync(path.join(process.cwd(), "docs/sql/verify-schema-summary.sql"), "utf8");

async function main() {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const tail = files.slice(-2);
  if (files.length !== 7 || tail[0] !== "0006_account_recovery.sql" || tail[1] !== "0007_owner_mfa_replacement.sql") {
    throw new Error("Unexpected migration sequence.");
  }
  const name = `tasbihtrack_preflight_${process.pid}`;
  const admin = await connectLocal("postgres");
  await admin.query(`create database ${name}`);
  const db = await connectLocal(name);
  const stage = async () => {
    await db.query("begin read only");
    try {
      const rows = (await db.query(preflight)).rows;
      const checks = (await db.query(summary)).rows;
      return { rows, stage: rows[0].Stage, check12: checks.find((r) => r["Check ID"] === 12).Status };
    } finally {
      await db.query("rollback");
    }
  };
  const expect = (label, actual, wanted) => {
    if (actual !== wanted) throw new Error(`${label}: expected ${wanted}, got ${actual}`);
    console.log(`PASS ${label}: ${actual}`);
  };
  try {
    for (const file of files.slice(0, 5)) await db.query(read(file));
    await db.query(`insert into users (username, username_normalized, password_hash, preferences)
                    values ('preflight_user', 'preflight_user', 'synthetic-hash', '{}'::jsonb)`);
    const before = await stage();
    expect("pre-migration stage", before.stage, "READY_FOR_MIGRATION");
    expect("pre-migration summary check 12", before.check12, "UNKNOWN");

    let refused = false;
    try {
      await db.query(read(tail[1]));
    } catch {
      refused = true;
    }
    expect("0007 before 0006 is refused", refused, true);
    expect("stage unchanged after refused 0007", (await stage()).stage, "READY_FOR_MIGRATION");

    await db.query(read(tail[0]));
    expect("stage between 0006 and 0007", (await stage()).stage, "STOP_AND_REVIEW");
    await db.query(read(tail[1]));
    const after = await stage();
    for (const row of after.rows.slice(0, 12)) {
      console.log(`  ${row["Check name"]}: ${row.Actual}`);
    }
    expect("post-migration stage", after.stage, "MIGRATION_VERIFIED");
    expect("post-migration summary check 12", after.check12, "PASS");
    expect("core aggregates preserved", JSON.stringify(after.rows.slice(12)) === JSON.stringify(before.rows.slice(12)), true);

    for (const file of tail) await db.query(read(file));
    expect("re-applied 0006 and 0007", (await stage()).stage, "MIGRATION_VERIFIED");
  } finally {
    await db.end();
    await admin.query(`drop database if exists ${name}`);
    await admin.end();
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exitCode = 1;
});
