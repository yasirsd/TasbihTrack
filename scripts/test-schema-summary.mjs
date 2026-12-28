#!/usr/bin/env node
// Local-only tests for docs/sql/verify-schema-summary.sql.
// Uses the isolated development cluster and disposable fixture databases.
// Never connects to production.

import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import {
  LOCAL_DB,
  applyMigrations,
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  loadLocalSecrets,
  localDatabaseUrl,
} from "./lib/local-db.mjs";

const SUMMARY_SQL = fs.readFileSync(
  path.join(process.cwd(), "docs", "sql", "verify-schema-summary.sql"),
  "utf8",
);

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

async function runSummary(client) {
  await client.query("begin read only");
  try {
    const result = await client.query(SUMMARY_SQL);
    return result.rows;
  } finally {
    await client.query("rollback");
  }
}

function statusOf(rows, id) {
  return rows.find((row) => Number(row["Check ID"]) === id)?.Status ?? null;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function printRows(title, rows) {
  console.log(`\n== ${title} ==`);
  for (const row of rows) {
    console.log(
      `${String(row["Check ID"]).padStart(2, " ")} ${String(row.Status).padEnd(7, " ")} ${row["Check name"]} — ${row.Explanation}`,
    );
  }
}

async function withFixture(secrets, name, setup, inspect) {
  const admin = adminClient(secrets);
  await admin.connect();
  try {
    // Fail closed if another run owns this database.
    await admin.query(`create database ${name}`);
  } finally {
    await admin.end();
  }

  const client = adminClient(secrets, name);
  await client.connect();
  try {
    await setup(client);
    const rows = await runSummary(client);
    await inspect(rows);
    return rows;
  } finally {
    await client.end();
    const dropper = adminClient(secrets);
    await dropper.connect();
    try {
      await dropper.query(`drop database if exists ${name}`);
    } finally {
      await dropper.end();
    }
    await dropFixtureRoles(secrets);
  }
}

async function dropFixtureRoles(secrets) {
  const admin = adminClient(secrets);
  await admin.connect();
  try {
    await admin.query("drop role if exists anon");
    await admin.query("drop role if exists authenticated");
    await admin.query("drop role if exists api_parent");
  } finally {
    await admin.end();
  }
}

async function main() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "test-schema-summary");
  const secrets = loadLocalSecrets();
  if (!secrets) throw new Error("Local database secrets are missing.");
  const healthy = await connectLocal();
  let healthyRows;
  try {
    const roles = await healthy.query("select 1 from pg_roles where rolname in ('anon','authenticated','api_parent')");
    assert(!roles.rowCount, "Refusing to replace pre-existing fixture roles");
    healthyRows = await runSummary(healthy);
  } finally {
    await healthy.end();
  }
  printRows("isolated tasbihtrack_dev", healthyRows);
  assert(healthyRows.length === 12, "Healthy run must return 12 checks.");
  assert(statusOf(healthyRows, 1) === "PASS", "Healthy tables should PASS.");
  assert(statusOf(healthyRows, 3) === "PASS", "Healthy constraints should PASS.");
  assert(statusOf(healthyRows, 4) === "PASS", "Healthy indexes should PASS.");
  assert(statusOf(healthyRows, 10) === "UNKNOWN", "Missing CLI history should be UNKNOWN.");
  assert(
    healthyRows.every((row) => row.Status),
    "Missing optional history must not abort the summary.",
  );

  const emptyRows = await withFixture(
    secrets,
    "tasbihtrack_verify_empty",
    async () => undefined,
    async (rows) => {
      printRows("empty fixture database", rows);
      assert(rows.length === 12, "Empty database must still return every check.");
      for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]) {
        assert(statusOf(rows, id) !== "PASS", `Check ${id} must not PASS on an empty database.`);
      }
      assert(statusOf(rows, 10) === "UNKNOWN", "Empty database history check should be UNKNOWN.");
      assert(statusOf(rows, 12) === "UNKNOWN", "Empty database recovery check should be UNKNOWN.");
    },
  );

  await withFixture(
    secrets,
    "tasbihtrack_verify_constraint",
    async (client) => {
      await applyMigrations(client);
      await client.query("alter table public.users drop constraint users_username_len_chk");
      await client.query("create table public.decoy (id integer)");
      await client.query(
        "alter table public.decoy add constraint users_username_len_chk check (id > 0)",
      );
    },
    async (rows) => {
      printRows("constraint name on the wrong table", rows);
      assert(statusOf(rows, 3) === "FAIL", "Wrong-table constraint identity must FAIL.");
      assert(statusOf(rows, 1) === "PASS", "Unrelated table check should still run.");
    },
  );

  await withFixture(
    secrets,
    "tasbihtrack_verify_index",
    async (client) => {
      await applyMigrations(client);
      await client.query("drop index public.sessions_user_id_idx");
      await client.query("create index sessions_user_id_idx on public.trackers (user_id)");
    },
    async (rows) => {
      printRows("index name on the wrong table", rows);
      assert(statusOf(rows, 4) === "FAIL", "Wrong-table index identity must FAIL.");
      assert(statusOf(rows, 1) === "PASS", "Unrelated table check should still run.");
    },
  );

  await withFixture(secrets, "tasbihtrack_verify_history", async client => {
    await client.query("create schema supabase_migrations");
    await client.query("create table supabase_migrations.schema_migrations(version text)");
    assert(statusOf(await runSummary(client), 10) === "UNKNOWN", "Empty version history cannot pass");
    await client.query("insert into supabase_migrations.schema_migrations values ('test')");
  }, async rows => {
    assert(statusOf(rows, 10) === "PASS", "History should detect a version without exposing it");
    assert(statusOf(rows, 1) === "FAIL", "History alone cannot certify application tables");
  });

  await withFixture(secrets, "tasbihtrack_verify_definition", async client => {
    await applyMigrations(client);
    await client.query("drop index public.entries_user_date_idx");
    await client.query("create index entries_user_date_idx on public.progress_entries(amount) where deleted_at is null");
    await client.query("alter table public.trackers drop constraint trackers_target_chk, add constraint trackers_target_chk check (target_count >= 0)");
    await client.query("grant select(id) on public.users to public");
  }, async rows => {
    assert(statusOf(rows, 3) === "FAIL", "Wrong check expression must FAIL");
    assert(statusOf(rows, 4) === "FAIL", "Wrong index keys with matching predicate must FAIL");
    assert(statusOf(rows, 7) === "FAIL", "PUBLIC column grants must FAIL");
  });

  await withFixture(
    secrets,
    "tasbihtrack_verify_public",
    async (client) => {
      await applyMigrations(client);
      await client.query("grant select on public.users to public");
    },
    async (rows) => {
      printRows("PUBLIC select grant", rows);
      assert(statusOf(rows, 7) === "FAIL", "PUBLIC table privilege must FAIL.");
    },
  );

  await withFixture(
    secrets,
    "tasbihtrack_verify_inherit",
    async (client) => {
      await applyMigrations(client);
      await client.query("create role anon nologin");
      await client.query("create role authenticated nologin");
      await client.query("create role api_parent nologin");
      await client.query("grant select on public.users to api_parent");
      await client.query("grant api_parent to anon");
    },
    async (rows) => {
      printRows("inherited anon privilege", rows);
      assert(statusOf(rows, 7) === "FAIL", "Inherited API privilege must FAIL.");
    },
  );

  await withFixture(
    secrets,
    "tasbihtrack_verify_column",
    async (client) => {
      await applyMigrations(client);
      await client.query("alter table public.users drop column avatar_config");
    },
    async (rows) => {
      printRows("missing avatar_config column", rows);
      assert(rows.length === 12, "Missing column must not abort the summary.");
      assert(statusOf(rows, 2) === "FAIL", "Missing column must FAIL the column check.");
      assert(statusOf(rows, 11) === "FAIL", "Missing avatar_config must FAIL the leftover check.");
      assert(statusOf(rows, 1) === "PASS", "Table check should still PASS.");
      assert(statusOf(rows, 10) === "UNKNOWN", "Optional history should remain UNKNOWN.");
    },
  );

  await withFixture(
    secrets,
    "tasbihtrack_verify_roles",
    async (client) => {
      await applyMigrations(client);
      await client.query("create role anon nologin");
      await client.query("create role authenticated nologin");
    },
    async (rows) => {
      printRows("Supabase-like roles with no grants", rows);
      assert(statusOf(rows, 7) === "PASS", "Present API roles with no privileges should PASS.");
    },
  );

  await dropFixtureRoles(secrets);
  console.log("\nSchema summary fixture tests passed.");
  return { healthyRows, emptyRows };
}

main().catch(async (err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
