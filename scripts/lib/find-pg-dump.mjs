import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function tryVersion(bin) {
  const result = spawnSync(bin, ["--version"], { encoding: "utf8" });
  if (result.status !== 0) return null;
  const text = `${result.stdout} ${result.stderr}`.trim();
  const match = text.match(/(\d+)\.(\d+)/);
  return {
    bin,
    text,
    major: match ? Number(match[1]) : null,
  };
}

function windowsToolCandidates(exeName) {
  const candidates = [];
  const portable = path.join(os.homedir(), "1011-tools", "pgsql", "bin", exeName);
  candidates.push(portable);
  const roots = [
    process.env["ProgramFiles"],
    process.env["ProgramFiles(x86)"],
  ].filter(Boolean);
  for (const root of roots) {
    const pgRoot = path.join(root, "PostgreSQL");
    if (!fs.existsSync(pgRoot)) continue;
    for (const entry of fs.readdirSync(pgRoot)) {
      candidates.push(path.join(pgRoot, entry, "bin", exeName));
    }
  }
  return candidates;
}

/**
 * Locate a compatible PostgreSQL client binary. Does not install anything.
 *
 * @param {string} exeName
 * @param {string | undefined} envPath
 * @returns {{ bin: string, text: string, major: number | null } | null}
 */
export function findPgTool(exeName, envPath) {
  const candidates = [];
  if (envPath) candidates.push(envPath);
  candidates.push(exeName.replace(/\.exe$/i, ""));
  if (process.platform === "win32") {
    candidates.push(...windowsToolCandidates(exeName));
  }
  for (const candidate of candidates) {
    const found = tryVersion(candidate);
    if (found) return found;
  }
  return null;
}

/**
 * Locate a compatible pg_dump client. Does not install anything.
 *
 * @returns {{ bin: string, text: string, major: number | null } | null}
 */
export function findPgDump() {
  return findPgTool("pg_dump.exe", process.env.PG_DUMP_PATH);
}

/**
 * Locate a compatible pg_restore client. Does not install anything.
 *
 * @returns {{ bin: string, text: string, major: number | null } | null}
 */
export function findPgRestore() {
  return findPgTool("pg_restore.exe", process.env.PG_RESTORE_PATH);
}

export function parseServerMajor(versionText) {
  const match = String(versionText).match(/PostgreSQL\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}
