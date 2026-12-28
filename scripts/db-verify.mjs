#!/usr/bin/env node
// Read-only schema verification for the isolated local database.
// Usage: npm run db:verify
//
// Summarises docs/sql/verify-schema-readonly.sql as PASS / FAIL / UNKNOWN.
// Never prints user rows, password hashes, session tokens, or progress notes.

import fs from "node:fs";
import path from "node:path";
import {
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  localDatabaseUrl,
} from "./lib/local-db.mjs";

const EXPECTED_TABLES = [
  "login_attempts",
  "progress_entries",
  "sessions",
  "tracker_events",
  "trackers",
  "users",
];

function extractBlocks(sql) {
  const blocks = [];
  const parts = sql.split(/^-- =+\r?\n-- (\d+)\. /m);
  for (let i = 1; i < parts.length; i += 2) {
    const id = Number(parts[i]);
    const body = parts[i + 1] ?? "";
    const lines = body.split(/\r?\n/);
    const title = (lines[0] ?? "").replace(/\?+$/, "").trim();
    const statements = lines
      .slice(1)
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .split(";")
      .map((chunk) => chunk.trim())
      .filter(Boolean);
    blocks.push({ id, title, statements });
  }
  return blocks;
}

function classify(block, rows, error) {
  if (error) {
    if (block.id === 13) return { status: "UNKNOWN", detail: "CLI migration history table is absent" };
    return { status: "FAIL", detail: error.message };
  }
  switch (block.id) {
    case 1: {
      const names = rows.map((row) => row.table_name).sort();
      const ok = EXPECTED_TABLES.every((name) => names.includes(name));
      return { status: ok ? "PASS" : "FAIL", detail: `${names.length} tables` };
    }
    case 2:
      return { status: rows.length > 0 ? "PASS" : "FAIL", detail: `${rows.length} columns` };
    case 3:
    case 5:
    case 7:
      return {
        status: rows.length === 0 ? "PASS" : "FAIL",
        detail: rows.length === 0 ? "none missing" : `${rows.length} missing`,
      };
    case 4:
      return { status: rows.length > 0 ? "PASS" : "FAIL", detail: `${rows.length} constraints` };
    case 6:
      return { status: rows.length > 0 ? "PASS" : "FAIL", detail: `${rows.length} indexes` };
    case 8: {
      const ok = rows.length === 6 && rows.every((row) => row.rls_enabled === true);
      return { status: ok ? "PASS" : "FAIL", detail: `${rows.length} tables` };
    }
    case 9:
    case 10:
      return {
        status: rows.length === 0 ? "PASS" : "FAIL",
        detail: rows.length === 0 ? "none" : `${rows.length} unexpected rows`,
      };
    case 11:
      return { status: rows.length >= 3 ? "PASS" : "FAIL", detail: `${rows.length} triggers` };
    case 12:
      return { status: rows.length === 4 ? "PASS" : "FAIL", detail: `${rows.length} enum values` };
    case 13:
      return { status: "UNKNOWN", detail: "CLI history is optional for this project" };
    case 14: {
      const values = Object.values(rows[0] ?? {}).map(Number);
      const ok = values.length > 0 && values.every((n) => n === 0);
      return { status: ok ? "PASS" : "FAIL", detail: "aggregate leftover counts only" };
    }
    case 15:
      return { status: "PASS", detail: "aggregate counts collected privately" };
    case 16: {
      if (rows.length === 0) {
        return { status: "UNKNOWN", detail: "recovery tables absent" };
      }
      const tablesOk = rows.length === 6 && rows.every((row) => row.rls_enabled === true);
      const replacementOk = rows.every(
        (row) => row.replacement_ready === true || row.replacement_ready === "t",
      );
      const ok = tablesOk && replacementOk;
      return {
        status: ok ? "PASS" : "FAIL",
        detail: `${rows.length} recovery tables`,
      };
    }
    default:
      return { status: "UNKNOWN", detail: "no classifier" };
  }
}

async function main() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "db:verify");

  const sqlPath = path.join(process.cwd(), "docs", "sql", "verify-schema-readonly.sql");
  const blocks = extractBlocks(fs.readFileSync(sqlPath, "utf8"));
  const client = await connectLocal();
  await client.query("begin read only");

  let failed = 0;
  try {
    for (const block of blocks) {
      let rows = [];
      let error = null;
      try {
        await client.query("savepoint verify_block");
        for (const statement of block.statements) {
          const result = await client.query(statement);
          rows = result.rows ?? [];
        }
        await client.query("release savepoint verify_block");
      } catch (err) {
        error = err;
        await client.query("rollback to savepoint verify_block");
      }
      const outcome = classify(block, rows, error);
      if (outcome.status === "FAIL") failed += 1;
      console.log(`${outcome.status.padEnd(7)} ${block.id}. ${block.title} — ${outcome.detail}`);
    }
  } finally {
    await client.query("rollback");
    await client.end();
  }

  if (failed > 0) {
    console.error(`Verification finished with ${failed} FAIL check(s).`);
    process.exit(1);
  }
  console.log("Verification finished. No personal rows were printed.");
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
