#!/usr/bin/env node
// Verify encrypted backup archive integrity.
// Usage: npm run db:backup:verify -- --file <path>
// Optional restoration test against a throwaway local database:
//   npm run db:backup:verify -- --file <path> --restore-local
//   npm run db:backup:verify -- --file <path> --restore-isolated
//
// Archive integrity is not the same as a successful restoration test.
// Restoration never targets production or tasbihtrack_dev.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decryptFile, verifyEncryptedArchive } from "./lib/backup-crypto.mjs";
import { readHidden, restoreTerminal } from "./lib/hidden-input.mjs";
import {
  formatRestoreReport,
  restorePlaintextIsolated,
} from "./lib/isolated-restore.mjs";

function argValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx < 0) return null;
  return process.argv[idx + 1] ?? null;
}

function latestArchive() {
  const dir = process.argv.includes("--test")
    ? path.resolve(".local", "backups")
    : path.join(os.homedir(), "1011-backups");
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".dump.enc"))
    .map((name) => path.join(dir, name))
    .sort();
  return files.at(-1) ?? null;
}

function stageError(stage, message) {
  const error = new Error(message);
  error.stage = stage;
  return error;
}

async function main() {
  const file = argValue("--file") ?? latestArchive();
  if (!file || !fs.existsSync(file)) {
    throw stageError("archive path", "No encrypted backup archive found.");
  }

  const testMode = process.argv.includes("--test");
  let passphrase;
  try {
    passphrase = testMode
      ? process.env.TASBIHTRACK_BACKUP_PASSPHRASE
      : await readHidden("Backup passphrase: ");
  } catch (err) {
    throw stageError("backup passphrase", err?.message ?? String(err));
  }
  if (!passphrase) {
    throw stageError("backup passphrase", "Backup passphrase is required.");
  }

  let integrity;
  try {
    integrity = verifyEncryptedArchive(file, passphrase);
  } catch (err) {
    throw stageError("archive authentication", err?.message ?? String(err));
  }
  console.log("Archive integrity: PASS");
  console.log(`Authenticated bytes: ${integrity.bytes}`);
  console.log("This check does not prove that a database restore will succeed.");

  if (process.argv.includes("--restore-local") || process.argv.includes("--restore-isolated")) {
    let restored;
    try {
      const plaintext = decryptFile(file, passphrase);
      restored = await restorePlaintextIsolated(plaintext);
    } catch (err) {
      throw stageError("isolated restoration", err?.message ?? String(err));
    }
    console.log(formatRestoreReport(restored));
  }
}

main().catch((err) => {
  restoreTerminal();
  if (err?.stage) console.error(`Stage: ${err.stage}`);
  console.error(err?.message ?? String(err));
  process.exitCode = 1;
});
