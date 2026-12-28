#!/usr/bin/env node
// Apply additive migration 0007 to the isolated local database only.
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
  assertNotProductionUrl(url, "apply-local-0007");
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "0007_owner_mfa_replacement.sql"),
    "utf8",
  );
  const client = await connectLocal();
  try {
    await client.query(sql);
    const check = await client.query(
      `select count(*)::int as n
         from information_schema.columns
        where table_schema = 'public'
          and table_name = 'owner_mfa'
          and column_name in ('replacement_secret_ciphertext', 'replacement_started_at')`,
    );
    console.log(`Local replacement columns present: ${check.rows[0].n} of 2`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
