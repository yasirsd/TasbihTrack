import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { assertNotProductionUrl } from "./local-db.mjs";

describe("local database command guards", () => {
  it("accepts the isolated development URL", () => {
    expect(() =>
      assertNotProductionUrl(
        "postgres://tasbihtrack_dev:secret@127.0.0.1:55432/tasbihtrack_dev",
        "test",
      ),
    ).not.toThrow();
  });

  it("refuses Supabase and other remote URLs", () => {
    expect(() =>
      assertNotProductionUrl(
        "postgres://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
        "test",
      ),
    ).toThrow(/isolated/);
    expect(() =>
      assertNotProductionUrl(
        "postgres://u:p@db.example.supabase.co:5432/postgres",
        "test",
      ),
    ).toThrow(/isolated/);
  });

  it("keeps the local database password out of pg_dump arguments", () => {
    const source = fs.readFileSync(new URL("../db-backup.mjs", import.meta.url), "utf8");
    expect(source).toMatch(/PGPASSWORD/);
    expect(source).not.toMatch(/--dbname", secretsUrl/);
    expect(source).not.toMatch(/--dbname", url/);
  });

  it("uses native pg_dump password prompting for production", () => {
    const source = fs.readFileSync(new URL("../db-backup.mjs", import.meta.url), "utf8");
    expect(source).toMatch(/"--password"/);
    expect(source).toMatch(/delete env\.PGPASSWORD/);
    expect(source).not.toMatch(/Supabase database password/);
    expect(source).not.toMatch(/inspectProductionTarget/);
    expect(source).not.toMatch(/new Client\(/);
  });
});
