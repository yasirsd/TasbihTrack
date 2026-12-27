#!/usr/bin/env node
// Stop the project-local isolated PostgreSQL cluster.
// Usage: npm run db:dev:stop

import { isClusterRunning, stopLocalCluster } from "./lib/local-db.mjs";

async function main() {
  if (!isClusterRunning()) {
    console.log("Local development database is not running.");
    return;
  }
  await stopLocalCluster();
  console.log("Local development database stopped.");
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
