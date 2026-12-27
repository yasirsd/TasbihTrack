import { spawnSync } from "node:child_process";
import fs from "node:fs";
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

/**
 * Locate a compatible pg_dump client. Does not install anything.
 *
 * @returns {{ bin: string, text: string, major: number | null } | null}
 */
export function findPgDump() {
  const candidates = [];
  if (process.env.PG_DUMP_PATH) candidates.push(process.env.PG_DUMP_PATH);
  candidates.push("pg_dump");
  if (process.platform === "win32") {
    const roots = [
      process.env["ProgramFiles"],
      process.env["ProgramFiles(x86)"],
    ].filter(Boolean);
    for (const root of roots) {
      const pgRoot = path.join(root, "PostgreSQL");
      if (!fs.existsSync(pgRoot)) continue;
      for (const entry of fs.readdirSync(pgRoot)) {
        candidates.push(path.join(pgRoot, entry, "bin", "pg_dump.exe"));
      }
    }
  }
  for (const candidate of candidates) {
    const found = tryVersion(candidate);
    if (found) return found;
  }
  return null;
}

export function parseServerMajor(versionText) {
  const match = String(versionText).match(/PostgreSQL\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}
