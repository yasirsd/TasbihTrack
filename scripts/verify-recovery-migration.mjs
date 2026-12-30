#!/usr/bin/env node
// Rehearse the production recovery migration order on a disposable local database.
// Also proves that unrelated sequence grants survive migrations 0006 and 0007.

import fs from "node:fs";
import path from "node:path";
import { connectLocal } from "./lib/local-db.mjs";

const dir = path.join(process.cwd(), "supabase", "migrations");
const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
const preflight = fs.readFileSync(path.join(process.cwd(), "docs/sql/verify-recovery-migration.sql"), "utf8");
const summary = fs.readFileSync(path.join(process.cwd(), "docs/sql/verify-schema-summary.sql"), "utf8");
const API_ROLES = ["anon", "authenticated"];

async function main() {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  if (
    files.length < 7 ||
    files[5] !== "0006_account_recovery.sql" ||
    files[6] !== "0007_owner_mfa_replacement.sql"
  ) {
    throw new Error("Unexpected migration sequence.");
  }
  if (/revoke all on all sequences in schema public/i.test(read(files[5]))) {
    throw new Error("Migration 0006 still revokes every sequence in schema public.");
  }

  const name = `tasbihtrack_preflight_${process.pid}`;
  const admin = await connectLocal("postgres");
  const createdRoles = [];
  await admin.query(`create database ${name}`);
  const db = await connectLocal(name);

  const stage = async () => {
    await db.query("begin read only");
    try {
      const rows = (await db.query(preflight)).rows;
      const checks = (await db.query(summary)).rows;
      return {
        rows,
        stage: rows[0].Stage,
        check12: checks.find((r) => r["Check ID"] === 12).Status,
        aggregates: rows.filter((r) => r.Stage === "RECORD"),
      };
    } finally {
      await db.query("rollback");
    }
  };
  const expect = (label, actual, wanted) => {
    if (actual !== wanted) throw new Error(`${label}: expected ${wanted}, got ${actual}`);
    console.log(`PASS ${label}: ${actual}`);
  };
  const sequencePrivs = async (sequence) => {
    const rows = [];
    for (const role of [...API_ROLES, "public"]) {
      const result = await db.query(
        `select
           has_sequence_privilege($1, $2, 'USAGE') as usage,
           has_sequence_privilege($1, $2, 'SELECT') as sel,
           has_sequence_privilege($1, $2, 'UPDATE') as upd`,
        [role, sequence],
      );
      rows.push({ role, ...result.rows[0] });
    }
    return rows;
  };

  try {
    for (const role of API_ROLES) {
      const present = await admin.query(`select 1 from pg_roles where rolname = $1`, [role]);
      if (!present.rowCount) {
        await admin.query(`create role ${role} nologin`);
        createdRoles.push(role);
      }
    }

    for (const file of files.slice(0, 5)) await db.query(read(file));
    await db.query(`insert into users (username, username_normalized, password_hash, preferences)
                    values ('preflight_user', 'preflight_user', 'synthetic-hash', '{}'::jsonb)`);
    await db.query(`create sequence public.unrelated_fixture_seq`);
    await db.query(`grant usage, select, update on sequence public.unrelated_fixture_seq to anon, authenticated, public`);
    const loginSeq = (await db.query(`select pg_get_serial_sequence('public.login_attempts', 'id') as seq`)).rows[0].seq;
    if (!loginSeq) throw new Error("login_attempts.id sequence was not found.");
    await db.query(`grant usage, select on sequence ${loginSeq} to anon, authenticated`);

    const beforeUnrelated = await sequencePrivs("public.unrelated_fixture_seq");
    const beforeLogin = await sequencePrivs(loginSeq);
    const before = await stage();
    expect("pre-migration stage", before.stage, "READY_FOR_MIGRATION");
    expect("pre-migration summary check 12", before.check12, "UNKNOWN");
    expect(
      "pre-migration sequence ownership",
      before.rows.find((r) => r["Check ID"] === 17).Actual,
      0,
    );

    let refused = false;
    try {
      await db.query(read(files[6]));
    } catch {
      refused = true;
    }
    expect("0007 before 0006 is refused", refused, true);
    expect("stage unchanged after refused 0007", (await stage()).stage, "READY_FOR_MIGRATION");

    await db.query(read(files[5]));
    expect("stage between 0006 and 0007", (await stage()).stage, "STOP_AND_REVIEW");
    await db.query(read(files[6]));
    for (const file of files.slice(7)) await db.query(read(file));
    const after = await stage();
    for (const row of after.rows.filter((r) => r.Stage !== "RECORD")) {
      console.log(`  ${row["Check name"]}: ${row.Actual}`);
    }
    expect("post-migration stage", after.stage, "MIGRATION_VERIFIED");
    expect("post-migration summary check 12", after.check12, "PASS");
    expect("core aggregates preserved", JSON.stringify(after.aggregates) === JSON.stringify(before.aggregates), true);
    expect(
      "recovery sequence owned by recovery_rate_events.id",
      after.rows.find((r) => r["Check ID"] === 17).Actual,
      1,
    );
    expect(
      "recovery sequence privileges revoked",
      after.rows.find((r) => r["Check ID"] === 18).Actual,
      0,
    );

    const recoverySeq = (await db.query(`select pg_get_serial_sequence('public.recovery_rate_events', 'id') as seq`)).rows[0].seq;
    expect("recovery sequence resolved", Boolean(recoverySeq), true);
    const recoveryPrivs = await sequencePrivs(recoverySeq);
    expect(
      "recovery sequence has no API or PUBLIC privileges",
      recoveryPrivs.every((row) => !row.usage && !row.sel && !row.upd),
      true,
    );
    expect(
      "unrelated sequence grants unchanged",
      JSON.stringify(await sequencePrivs("public.unrelated_fixture_seq")) === JSON.stringify(beforeUnrelated),
      true,
    );
    expect(
      "login_attempts sequence grants unchanged",
      JSON.stringify(await sequencePrivs(loginSeq)) === JSON.stringify(beforeLogin),
      true,
    );

    const inserted = await db.query(
      `insert into public.recovery_rate_events (scope, subject_hash, success)
       values ('owner_reauth', 'preflight-owner-insert', false)
       returning id`,
    );
    expect("database owner can insert recovery rate events", inserted.rowCount, 1);
    await db.query(`delete from public.recovery_rate_events where subject_hash = 'preflight-owner-insert'`);

    for (const file of files.slice(5)) await db.query(read(file));
    const reapplied = await stage();
    expect("re-applied 0006 and 0007", reapplied.stage, "MIGRATION_VERIFIED");
    expect(
      "unrelated sequence grants unchanged after reapply",
      JSON.stringify(await sequencePrivs("public.unrelated_fixture_seq")) === JSON.stringify(beforeUnrelated),
      true,
    );
    expect(
      "login_attempts sequence grants unchanged after reapply",
      JSON.stringify(await sequencePrivs(loginSeq)) === JSON.stringify(beforeLogin),
      true,
    );
    expect("core aggregates preserved after reapply", JSON.stringify(reapplied.aggregates) === JSON.stringify(before.aggregates), true);
  } finally {
    await db.end();
    await admin.query(`drop database if exists ${name}`);
    for (const role of createdRoles) {
      await admin.query(`drop role if exists ${role}`);
    }
    await admin.end();
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exitCode = 1;
});
