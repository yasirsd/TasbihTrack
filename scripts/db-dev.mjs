#!/usr/bin/env node
// Start the project-local isolated PostgreSQL cluster for development.
// Usage: npm run db:dev

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pg_ctl } from "@embedded-postgres/windows-x64";
import {
  LOCAL_DB,
  applyMigrations,
  connectLocal,
  createEmbeddedPostgres,
  ensureDatabaseExists,
  ensureLocalSecrets,
  isClusterInitialised,
  isClusterRunning,
  writeDevelopmentEnv,
} from "./lib/local-db.mjs";

async function main() {
  if (process.platform !== "win32") {
    throw new Error("This isolated development database command currently supports Windows.");
  }

  const secrets = ensureLocalSecrets();
  writeDevelopmentEnv(secrets);

  if (!isClusterInitialised()) {
    console.log("Initialising isolated UTF8 PostgreSQL cluster…");
    fs.mkdirSync(LOCAL_DB.dataDir, { recursive: true });
    const pg = createEmbeddedPostgres(secrets);
    await pg.initialise();
  }

  if (!isClusterRunning()) {
    const logFile = path.join(process.cwd(), ".local", "postgres.log");
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const started = spawnSync(
      pg_ctl,
      [
        "-D",
        LOCAL_DB.dataDir,
        "-l",
        logFile,
        "-o",
        `-p ${LOCAL_DB.port} -c listen_addresses=127.0.0.1`,
        "start",
      ],
      { encoding: "utf8", stdio: "ignore", windowsHide: true },
    );
    if (started.status !== 0) {
      throw new Error(started.stderr || started.stdout || "Failed to start local PostgreSQL.");
    }
  }

  await ensureDatabaseExists(secrets);
  const client = await connectLocal();
  const files = await applyMigrations(client);
  const ident = await client.query(
    "select current_database() as db, current_setting('server_encoding') as encoding, version() as v",
  );
  await client.end();

  console.log("Local development database is ready.");
  console.log(`Host: ${LOCAL_DB.host}`);
  console.log(`Port: ${LOCAL_DB.port}`);
  console.log(`Database: ${ident.rows[0].db}`);
  console.log(`Encoding: ${ident.rows[0].encoding}`);
  console.log(ident.rows[0].v);
  console.log(`Migrations applied: ${files.join(", ")}`);
  console.log("Wrote .env.development.local for Next.js development.");
  console.log("Stop with: npm run db:dev:stop");
  console.log("No production credentials were used.");
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
