import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  isDirectConnectivityError,
  loadProductionBackupConfig,
  selectProductionBackupTarget,
} from "./production-backup-config.mjs";

function writeConfig(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "1011-backup-config-"));
  const file = path.join(dir, "production-backup.json");
  fs.writeFileSync(file, JSON.stringify(contents, null, 2));
  return { dir, file };
}

describe("production backup config", () => {
  it("loads direct defaults and refuses stored secrets", () => {
    const ok = writeConfig({
      project: "tasbihtrack-db",
      projectRef: "exampleproj",
      preferredMode: "direct",
      direct: {
        host: "db.exampleproj.supabase.co",
        port: 5432,
        database: "postgres",
        user: "postgres",
      },
    });
    const config = loadProductionBackupConfig(ok.file);
    expect(config.direct.host).toBe("db.exampleproj.supabase.co");
    expect(selectProductionBackupTarget(config).host).toBe(
      "db.exampleproj.supabase.co",
    );
    fs.rmSync(ok.dir, { recursive: true, force: true });

    const bad = writeConfig({
      project: "tasbihtrack-db",
      projectRef: "exampleproj",
      preferredMode: "direct",
      password: "should-not-be-here",
      direct: {
        host: "db.exampleproj.supabase.co",
        port: 5432,
        database: "postgres",
        user: "postgres",
      },
    });
    expect(() => loadProductionBackupConfig(bad.file)).toThrow(/must not store password/);
    fs.rmSync(bad.dir, { recursive: true, force: true });
  });

  it("prefers the verified session pooler and keeps the direct option", () => {
    const ok = writeConfig({
      project: "tasbihtrack-db",
      projectRef: "exampleproj",
      preferredMode: "session-pooler",
      direct: {
        host: "db.exampleproj.supabase.co",
        port: 5432,
        database: "postgres",
        user: "postgres",
      },
      sessionPooler: {
        host: "aws-0-ap-south-1.pooler.supabase.com",
        port: 5432,
        database: "postgres",
        user: "postgres.exampleproj",
      },
    });
    const config = loadProductionBackupConfig(ok.file);
    expect(selectProductionBackupTarget(config).host).toBe(
      "aws-0-ap-south-1.pooler.supabase.com",
    );
    expect(selectProductionBackupTarget(config, { direct: true }).host).toBe(
      "db.exampleproj.supabase.co",
    );
    fs.rmSync(ok.dir, { recursive: true, force: true });
  });

  it("refuses session-pooler mode without a host and refuses port 6543", () => {
    const missing = writeConfig({
      project: "tasbihtrack-db",
      projectRef: "exampleproj",
      preferredMode: "session-pooler",
      direct: {
        host: "db.exampleproj.supabase.co",
        port: 5432,
        database: "postgres",
        user: "postgres",
      },
    });
    expect(() => loadProductionBackupConfig(missing.file)).toThrow(
      /requires sessionPooler.host/,
    );
    fs.rmSync(missing.dir, { recursive: true, force: true });

    const txn = writeConfig({
      project: "tasbihtrack-db",
      projectRef: "exampleproj",
      preferredMode: "session-pooler",
      direct: {
        host: "db.exampleproj.supabase.co",
        port: 5432,
        database: "postgres",
        user: "postgres",
      },
      sessionPooler: {
        host: "aws-0-ap-south-1.pooler.supabase.com",
        port: 6543,
        database: "postgres",
        user: "postgres.exampleproj",
      },
    });
    expect(() => loadProductionBackupConfig(txn.file)).toThrow(/port 5432/);
    fs.rmSync(txn.dir, { recursive: true, force: true });
  });

  it("classifies IPv6 unreachable errors", () => {
    expect(
      isDirectConnectivityError(
        new Error('connection to server at "db.example.supabase.co" failed: Network is unreachable'),
      ),
    ).toBe(true);
    expect(isDirectConnectivityError({ code: "ENETUNREACH" })).toBe(true);
    expect(isDirectConnectivityError(new Error("password authentication failed"))).toBe(
      false,
    );
  });
});
