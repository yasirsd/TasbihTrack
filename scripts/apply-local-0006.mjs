#!/usr/bin/env node
// Apply additive migration 0006 to the isolated local database only.
import fs from "node:fs";
import path from "node:path";
import {
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  localDatabaseUrl,
} from "./lib/local-db.mjs";

async function main() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "apply-local-0006");
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "0006_account_recovery.sql"),
    "utf8",
  );
  const client = await connectLocal();
  try {
    await client.query(sql);
    const check = await client.query(
      `select count(*)::int as n
         from information_schema.tables
        where table_schema = 'public'
          and table_name in (
            'account_recovery_requests',
            'account_recovery_codes',
            'account_recovery_events',
            'owner_mfa',
            'owner_emergency_codes',
            'recovery_rate_events'
          )`,
    );
    console.log(`Local recovery tables present: ${check.rows[0].n} of 6`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
