import { describe, expect, it } from "vitest";
import {
  buildAppPgConfig,
  isLocalIsolatedDatabaseUrl,
  isRemoteProductionLikeUrl,
  sanitizeConnectionString,
} from "./pg-config.mjs";

describe("sanitizeConnectionString", () => {
  it("removes sslmode", () => {
    const out = sanitizeConnectionString(
      "postgres://u:p@host:6543/db?sslmode=require",
    );
    expect(out).not.toContain("sslmode");
  });

  it("removes every ssl-* parameter", () => {
    const url =
      "postgres://u:p@host:6543/db" +
      "?sslmode=require&sslcert=/x&sslkey=/y&sslrootcert=/z&sslcrl=/c&sslpassword=s&sslnegotiation=direct&ssl=true";
    const out = sanitizeConnectionString(url);
    for (const key of [
      "sslmode",
      "sslcert",
      "sslkey",
      "sslrootcert",
      "sslcrl",
      "sslpassword",
      "sslnegotiation",
      "ssl=",
    ]) {
      expect(out).not.toContain(key);
    }
  });

  it("preserves unrelated Supabase/pooler params", () => {
    const url =
      "postgres://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres" +
      "?sslmode=require&pgbouncer=true&supa=base-pooler.x";
    const out = sanitizeConnectionString(url);
    expect(out).toContain("pgbouncer=true");
    expect(out).toContain("supa=base-pooler.x");
    expect(out).not.toContain("sslmode");
  });

  it("preserves userinfo, host, port, db path", () => {
    const out = sanitizeConnectionString(
      "postgres://user.name:pw@aws-0-region.pooler.supabase.com:6543/postgres?sslmode=require",
    );
    expect(out).toContain("user.name");
    expect(out).toContain("aws-0-region.pooler.supabase.com:6543");
    expect(out).toContain("/postgres");
  });

  it("throws on empty input", () => {
    expect(() => sanitizeConnectionString("")).toThrow();
  });
});

describe("local isolated database safeguards", () => {
  const localUrl =
    "postgres://tasbihtrack_dev:secret@127.0.0.1:55432/tasbihtrack_dev";
  const supabaseUrl =
    "postgres://u:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";

  it("identifies only localhost tasbihtrack_dev as the isolated database", () => {
    expect(isLocalIsolatedDatabaseUrl(localUrl)).toBe(true);
    expect(
      isLocalIsolatedDatabaseUrl(
        "postgres://tasbihtrack_dev:secret@localhost:55432/tasbihtrack_dev",
      ),
    ).toBe(true);
    expect(isLocalIsolatedDatabaseUrl(supabaseUrl)).toBe(false);
    expect(
      isLocalIsolatedDatabaseUrl(
        "postgres://tasbihtrack_dev:secret@127.0.0.1:55432/postgres",
      ),
    ).toBe(false);
  });

  it("rejects port changes and connection parameter overrides", () => {
    expect(isLocalIsolatedDatabaseUrl(localUrl.replace("55432", "5432"))).toBe(false);
    expect(isLocalIsolatedDatabaseUrl(localUrl + "?host=elsewhere")).toBe(false);
  });

  it("flags Supabase hosts as production-like", () => {
    expect(isRemoteProductionLikeUrl(supabaseUrl)).toBe(true);
    expect(isRemoteProductionLikeUrl(localUrl)).toBe(false);
  });

  it("allows non-TLS only for the isolated local database with the explicit flag", () => {
    const config = buildAppPgConfig(localUrl, { TASBIHTRACK_LOCAL_DB: "1" });
    expect(config.ssl).toBe(false);
    expect(config.connectionString).toContain("tasbihtrack_dev");
  });

  it("refuses a local URL without the explicit flag", () => {
    expect(() => buildAppPgConfig(localUrl, {})).toThrow(/TASBIHTRACK_LOCAL_DB=1/);
  });

  it("refuses to apply the local flag to a Supabase URL", () => {
    expect(() =>
      buildAppPgConfig(supabaseUrl, { TASBIHTRACK_LOCAL_DB: "1" }),
    ).toThrow(/production fallback/);
  });
});
