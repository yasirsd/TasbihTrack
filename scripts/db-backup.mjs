#!/usr/bin/env node
// Owner-operated encrypted backup.
// Default: isolated local synthetic database.
// Production dumps are never taken by the agent. The owner runs:
//   npm run db:backup -- --owner-production
//
// Passwords are entered interactively and never accepted as command arguments.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LOCAL_DB,
  assertNotProductionUrl,
  connectLocal,
  loadDevelopmentEnv,
  loadLocalSecrets,
  localDatabaseUrl,
} from "./lib/local-db.mjs";
import { decryptFile, encryptFile, verifyEncryptedArchive } from "./lib/backup-crypto.mjs";
import { findPgDump, findPgRestore, parseServerMajor } from "./lib/find-pg-dump.mjs";
import { readConfirmedHidden, readHidden, restoreTerminal } from "./lib/hidden-input.mjs";
import {
  formatRestoreReport,
  restorePlaintextIsolated,
} from "./lib/isolated-restore.mjs";
import {
  APP_TABLES,
  assertOwnerProductionTarget,
  inspectCustomDumpListing,
  redactSecrets,
  resolveBackupTables,
} from "./lib/backup-source.mjs";
import {
  formatTargetBanner,
  loadProductionBackupConfig,
  selectProductionBackupTarget,
} from "./lib/production-backup-config.mjs";
import { parseBackupCli } from "./lib/backup-cli.mjs";

let cli = {
  production: false,
  test: false,
  direct: false,
  confirmPassphrase: false,
};

function backupDir() {
  return path.join(os.homedir(), "1011-backups");
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

async function writeCopyDump(client, outfile) {
  const chunks = [
    "-- 1011 Tracker logical dump (COPY fallback because pg_dump was not found)\n",
    "begin;\n",
  ];
  const present = await client.query(
    `select table_name
       from information_schema.tables
      where table_schema = 'public'
        and table_name = any($1::text[])`,
    [APP_TABLES],
  );
  const tables = resolveBackupTables(present.rows.map((row) => row.table_name)).tables;
  for (const table of tables) {
    const cols = await client.query(
      `select column_name
         from information_schema.columns
        where table_schema = 'public' and table_name = $1
        order by ordinal_position`,
      [table],
    );
    const columnList = cols.rows.map((row) => row.column_name).join(", ");
    chunks.push(`truncate public.${table} cascade;\n`);
    // Preserve PostgreSQL dates and timestamp precision (no JS timezone conversion).
    const data = await client.query({
      text: `select ${columnList} from public.${table}`,
      types: { getTypeParser: () => value => value },
    });
    chunks.push(`-- ${table} rows: ${data.rowCount}\n`);
    for (const row of data.rows) {
      const values = cols.rows.map((col) => sqlLiteral(row[col.column_name]));
      chunks.push(
        `insert into public.${table} (${columnList}) values (${values.join(", ")});\n`,
      );
    }
  }
  chunks.push("commit;\n");
  fs.writeFileSync(outfile, chunks.join(""), "utf8");
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (typeof value === "object") {
    return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function resolvePassphrase(testMode) {
  if (testMode) {
    const fromEnv = process.env.TASBIHTRACK_BACKUP_PASSPHRASE;
    if (!fromEnv) {
      throw new Error("Test backups require TASBIHTRACK_BACKUP_PASSPHRASE.");
    }
    return fromEnv;
  }
  if (cli.confirmPassphrase) {
    return readConfirmedHidden(
      "Backup passphrase (not stored with the archive): ",
      "Confirm backup passphrase: ",
    );
  }
  return readHidden("Backup passphrase (not stored with the archive): ");
}

function runPgDump({ pgDump, host, port, user, database, password, outfile, ssl }) {
  const env = { ...process.env, PGPASSWORD: password };
  if (ssl) {
    env.PGSSLMODE = "verify-full";
    env.PGSSLROOTCERT = path.resolve("certs", "supabase-ca.crt");
  } else {
    env.PGSSLMODE = "disable";
  }
  const dump = spawnSync(
    pgDump.bin,
    [
      "--format=custom",
      "--schema=public",
      "--no-owner",
      "--no-acl",
      "--no-password",
      "--file",
      outfile,
      "--host",
      host,
      "--port",
      String(port),
      "--username",
      user,
      "--dbname",
      database,
    ],
    { encoding: "utf8", env },
  );
  if (dump.status !== 0) {
    throw new Error(
      `pg_dump failed. ${redactSecrets(dump.stderr || dump.stdout, [password])}`,
    );
  }
}

function encryptAndVerify(tmpPlain, encryptedPath, passphrase) {
  encryptFile(tmpPlain, encryptedPath, passphrase);
  verifyEncryptedArchive(encryptedPath, passphrase);
  fs.unlinkSync(tmpPlain);
}

function stageError(stage, message) {
  const error = new Error(message);
  error.stage = stage;
  return error;
}

function nativeClientEnv({ ssl }) {
  const env = { ...process.env };
  delete env.PGPASSWORD;
  delete env.PGPASSFILE;
  if (ssl) {
    env.PGSSLMODE = "verify-full";
    env.PGSSLROOTCERT = path.resolve("certs", "supabase-ca.crt");
  } else {
    env.PGSSLMODE = "disable";
  }
  return env;
}

function runPgDumpNative({ pgDump, host, port, user, database, outfile, ssl }) {
  restoreTerminal();
  const dump = spawnSync(
    pgDump.bin,
    [
      "--format=custom",
      "--schema=public",
      "--no-owner",
      "--no-acl",
      "--password",
      "--file",
      outfile,
      "--host",
      host,
      "--port",
      String(port),
      "--username",
      user,
      "--dbname",
      database,
    ],
    { stdio: "inherit", env: nativeClientEnv({ ssl }) },
  );
  if (dump.error) {
    throw stageError(
      "pg_dump native authentication or dump",
      `pg_dump could not be started. ${dump.error.message}`,
    );
  }
  if (dump.status !== 0) {
    throw stageError(
      "pg_dump native authentication or dump",
      "pg_dump exited unsuccessfully. Use the PostgreSQL message above to distinguish a password prompt failure from a later dump error. The password was not stored.",
    );
  }
}

function verifyProductionDump(pgRestore, dumpPath) {
  if (!fs.existsSync(dumpPath)) {
    throw stageError(
      "dump identity verification",
      "pg_dump did not write a dump file.",
    );
  }
  const magic = Buffer.alloc(5);
  const fd = fs.openSync(dumpPath, "r");
  try {
    fs.readSync(fd, magic, 0, 5, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (magic.toString("utf8") !== "PGDMP") {
    throw stageError(
      "dump identity verification",
      "pg_dump did not produce a custom-format archive.",
    );
  }
  const listed = spawnSync(pgRestore.bin, ["--list", dumpPath], {
    encoding: "utf8",
  });
  if (listed.status !== 0) {
    throw stageError(
      "dump identity verification",
      `Could not read the dump table of contents. ${redactSecrets(listed.stderr || listed.stdout, [])}`,
    );
  }
  try {
    inspectCustomDumpListing(listed.stdout);
  } catch (err) {
    throw stageError("dump identity verification", err?.message ?? String(err));
  }
}

async function backupLocal() {
  loadDevelopmentEnv();
  const url = process.env.POSTGRES_URL ?? localDatabaseUrl();
  assertNotProductionUrl(url, "db:backup");

  const testMode = cli.test;
  console.log("Backup mode: local isolated database");
  const passphrase = await resolvePassphrase(testMode);
  const client = await connectLocal();
  const version = await client.query("select version() as v");
  const serverMajor = parseServerMajor(version.rows[0].v);
  const pgDump = findPgDump();

  const dir = testMode ? path.resolve(".local", "backups") : backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const base = `1011-local-${stamp()}`;
  const encryptedPath = path.join(dir, `${base}.dump.enc`);
  if (fs.existsSync(encryptedPath)) {
    throw new Error("Refusing to overwrite an existing backup file.");
  }

  const tmpPlain = path.join(dir, `${base}.plain.tmp`);
  let method = "copy-fallback";
  try {
    if (pgDump) {
      if (pgDump.major && serverMajor && pgDump.major < serverMajor) {
        throw new Error(
          `pg_dump major version ${pgDump.major} is older than server major version ${serverMajor}.`,
        );
      }
      const secrets = loadLocalSecrets();
      if (!secrets?.password) {
        throw new Error("Local database secrets are missing. Run npm run db:dev first.");
      }
      runPgDump({
        pgDump,
        host: LOCAL_DB.host,
        port: LOCAL_DB.port,
        user: LOCAL_DB.user,
        database: LOCAL_DB.database,
        password: secrets.password,
        outfile: tmpPlain,
        ssl: false,
      });
      method = "pg_dump-custom";
    } else {
      await client.query("begin isolation level repeatable read read only");
      await writeCopyDump(client, tmpPlain);
      await client.query("commit");
    }

    encryptAndVerify(tmpPlain, encryptedPath, passphrase);
  } catch (err) {
    if (fs.existsSync(tmpPlain)) fs.unlinkSync(tmpPlain);
    if (fs.existsSync(encryptedPath)) fs.unlinkSync(encryptedPath);
    throw err;
  } finally {
    await client.end();
  }

  console.log("Encrypted backup succeeded.");
  console.log(`Method: ${method}`);
  console.log(`Archive: ${encryptedPath}`);
  console.log("The passphrase is not stored with the archive.");
  console.log("Archive integrity was verified. This is not a restoration test.");
  if (!pgDump) {
    console.log(
      "pg_dump was not found. Production disaster recovery requires pg_dump. Portable client tools can be placed under %USERPROFILE%\\1011-tools\\pgsql\\bin.",
    );
  }
}

async function backupOwnerProduction() {
  if (cli.test) {
    throw stageError("configuration", "Production backup cannot run in --test mode.");
  }
  console.log("Backup mode: production");

  const pgDump = findPgDump();
  if (!pgDump) {
    throw stageError(
      "configuration",
      "Production backup requires pg_dump. Place PostgreSQL client tools under %USERPROFILE%\\1011-tools\\pgsql\\bin or install Command Line Tools only.",
    );
  }
  const pgRestore = findPgRestore();
  if (!pgRestore) {
    throw stageError(
      "configuration",
      "Production backup requires pg_restore to verify the dump listing.",
    );
  }

  let config;
  let target;
  try {
    config = loadProductionBackupConfig();
    assertOwnerProductionTarget({ ...config.direct, mode: "direct" });
    if (config.sessionPooler) {
      assertOwnerProductionTarget({ ...config.sessionPooler, mode: "session-pooler" });
    }
    target = selectProductionBackupTarget(config, {
      direct: cli.direct,
    });
  } catch (err) {
    throw stageError("configuration", err?.message ?? String(err));
  }

  console.log(formatTargetBanner(config, target));
  if (!process.stdin.isTTY) {
    throw stageError(
      "terminal",
      "Native database password entry requires a terminal. Refusing to read a password from a pipe or argument.",
    );
  }

  console.log("PostgreSQL will now prompt for the database password.");
  console.log("That prompt is separate from the backup encryption passphrase.");
  console.log("The production dump is read-only.");

  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const base = `1011-prod-${stamp()}`;
  const encryptedPath = path.join(dir, `${base}.dump.enc`);
  if (fs.existsSync(encryptedPath)) {
    throw stageError("archive protection", "Refusing to overwrite an existing backup file.");
  }
  const tmpPlain = path.join(dir, `${base}.plain.tmp`);
  let passphrase;

  try {
    runPgDumpNative({
      pgDump,
      host: target.host,
      port: target.port,
      user: target.user,
      database: target.database,
      outfile: tmpPlain,
      ssl: true,
    });
    verifyProductionDump(pgRestore, tmpPlain);
    console.log("Dump identity verification: PASS");
    console.log(`Connection mode: ${target.mode}`);

    restoreTerminal();
    try {
      passphrase = await resolvePassphrase(false);
    } catch (err) {
      throw stageError("backup passphrase", err?.message ?? String(err));
    }
    if (!passphrase) {
      throw stageError("backup passphrase", "Backup passphrase is required.");
    }
    try {
      encryptAndVerify(tmpPlain, encryptedPath, passphrase);
    } catch (err) {
      throw stageError("encryption or archive integrity", err?.message ?? String(err));
    }
  } catch (err) {
    if (fs.existsSync(tmpPlain)) fs.unlinkSync(tmpPlain);
    if (fs.existsSync(encryptedPath)) fs.unlinkSync(encryptedPath);
    throw err;
  }

  console.log("Encrypted production backup succeeded.");
  console.log("Method: pg_dump-custom");
  console.log(`Archive: ${encryptedPath}`);
  console.log("The passphrase is not stored with the archive.");
  console.log("Archive integrity was verified.");
  console.log("Keep the archive private. Do not upload it to GitHub or chat.");

  try {
    const plaintext = decryptFile(encryptedPath, passphrase);
    const restored = await restorePlaintextIsolated(plaintext);
    console.log(formatRestoreReport(restored));
  } catch (err) {
    throw stageError(
      "immediate isolated restoration",
      `${err?.message ?? String(err)} The encrypted archive was kept.`,
    );
  }
}

async function main() {
  cli = parseBackupCli();
  if (cli.production) {
    await backupOwnerProduction();
    return;
  }
  await backupLocal();
}

try {
  await main();
} catch (err) {
  restoreTerminal();
  if (err?.stage) {
    console.error(`Stage: ${err.stage}`);
  } else if (/Production backup|local backup|backup mode|owner-production/i.test(err?.message ?? "")) {
    console.error("Stage: backup mode");
  }
  console.error(err?.message ?? String(err));
  process.exitCode = 1;
}
