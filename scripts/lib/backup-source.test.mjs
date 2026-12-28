import { describe, expect, it } from "vitest";
import {
  assertOwnerProductionTarget,
  inspectCustomDumpListing,
  isBlockingRestoreFailure,
} from "./backup-source.mjs";

describe("owner production backup guards", () => {
  it("accepts a direct Supabase host", () => {
    expect(() =>
      assertOwnerProductionTarget({
        host: "db.example.supabase.co",
        port: 5432,
        database: "postgres",
      }),
    ).not.toThrow();
  });

  it("accepts a session pooler host on port 5432", () => {
    expect(() =>
      assertOwnerProductionTarget({
        host: "aws-0-ap-south-1.pooler.supabase.com",
        port: 5432,
        database: "postgres",
        mode: "session-pooler",
      }),
    ).not.toThrow();
  });

  it("refuses local, transaction pooler, and unexpected hosts", () => {
    expect(() =>
      assertOwnerProductionTarget({
        host: "127.0.0.1",
        port: 55432,
        database: "tasbihtrack_dev",
      }),
    ).toThrow(/local/);
    expect(() =>
      assertOwnerProductionTarget({
        host: "aws-0-ap-south-1.pooler.supabase.com",
        port: 6543,
        database: "postgres",
        mode: "session-pooler",
      }),
    ).toThrow(/6543/);
    expect(() =>
      assertOwnerProductionTarget({
        host: "aws-0-ap-south-1.pooler.supabase.com",
        port: 5432,
        database: "postgres",
      }),
    ).toThrow(/direct host/);
    expect(() =>
      assertOwnerProductionTarget({
        host: "db.example.com",
        port: 5432,
        database: "postgres",
      }),
    ).toThrow(/direct host/);
  });

  it("accepts a custom dump listing that contains the application tables", () => {
    const listing = [
      "215; 1259 16385 TABLE public users postgres",
      "216; 1259 16390 TABLE public sessions postgres",
      "217; 1259 16395 TABLE public login_attempts postgres",
      "218; 1259 16400 TABLE public trackers postgres",
      "219; 1259 16405 TABLE public progress_entries postgres",
      "220; 1259 16410 TABLE public tracker_events postgres",
      "221; 1259 16415 TABLE public account_recovery_requests postgres",
      "222; 1259 16420 TABLE public account_recovery_codes postgres",
      "223; 1259 16425 TABLE public account_recovery_events postgres",
      "224; 1259 16430 TABLE public owner_mfa postgres",
      "225; 1259 16435 TABLE public owner_emergency_codes postgres",
      "226; 1259 16440 TABLE public recovery_rate_events postgres",
    ].join("\n");
    expect(inspectCustomDumpListing(listing).tables).toHaveLength(12);
  });

  it("accepts a pre-0006 dump listing that contains only the original application tables", () => {
    const listing = [
      "215; 1259 16385 TABLE public users postgres",
      "216; 1259 16390 TABLE public sessions postgres",
      "217; 1259 16395 TABLE public login_attempts postgres",
      "218; 1259 16400 TABLE public trackers postgres",
      "219; 1259 16405 TABLE public progress_entries postgres",
      "220; 1259 16410 TABLE public tracker_events postgres",
    ].join("\n");
    expect(inspectCustomDumpListing(listing).tables).toHaveLength(6);
    expect(inspectCustomDumpListing(listing).schema).toBe("pre-0006");
  });

  it("refuses a dump listing that is missing an application table", () => {
    expect(() =>
      inspectCustomDumpListing("215; 1259 16385 TABLE public users postgres"),
    ).toThrow(/missing required tables/);
  });

  it("does not treat deferred avatar leftovers as a restore failure", () => {
    expect(
      isBlockingRestoreFailure({
        "Check ID": 11,
        Status: "FAIL",
        Explanation:
          "1 user rows still need the 0003-0005 avatar data migrations. Counts only; no personal values returned.",
      }),
    ).toBe(false);
    expect(
      isBlockingRestoreFailure({
        "Check ID": 1,
        Status: "FAIL",
        Explanation: "No application tables were found in schema public.",
      }),
    ).toBe(true);
    expect(
      isBlockingRestoreFailure({
        "Check ID": 11,
        Status: "FAIL",
        Explanation:
          "Avatar leftover check skipped row evaluation because public.users is missing.",
      }),
    ).toBe(true);
  });
});
