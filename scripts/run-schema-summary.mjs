#!/usr/bin/env node
// Run the consolidated read-only schema summary against the isolated local DB.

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
  assertNotProductionUrl(url, "db:verify:summary");
  const sql = fs.readFileSync(
    path.join(process.cwd(), "docs", "sql", "verify-schema-summary.sql"),
    "utf8",
  );
  const client = await connectLocal();
  try {
    await client.query("begin read only");
    const result = await client.query(sql);
    for (const row of result.rows) {
      console.log(
        `${String(row["Check ID"]).padStart(2, " ")} ${String(row.Status).padEnd(7, " ")} ${row["Check name"]} — ${row.Explanation}`,
      );
    }
  } finally {
    await client.query("rollback");
    await client.end();
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
