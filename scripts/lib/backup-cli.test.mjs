import { describe, expect, it } from "vitest";
import { parseBackupCli } from "./backup-cli.mjs";

describe("backup CLI routing", () => {
  it("defaults to local backup when no production flag is present", () => {
    expect(parseBackupCli(["node", "db-backup.mjs"], {})).toEqual({
      production: false,
      test: false,
      direct: false,
      confirmPassphrase: false,
    });
  });

  it("selects production mode for an exact --owner-production flag", () => {
    expect(
      parseBackupCli(["node", "db-backup.mjs", "--owner-production"], {}),
    ).toMatchObject({ production: true, confirmPassphrase: true });
  });

  it("treats a swallowed npm --owner-production flag as production mode", () => {
    expect(
      parseBackupCli(["node", "db-backup.mjs"], {
        npm_config_owner_production: "true",
      }),
    ).toMatchObject({ production: true });
  });

  it("refuses a trailing-backslash production flag instead of falling back to local", () => {
    expect(() =>
      parseBackupCli(["node", "db-backup.mjs", "--owner-production\\"], {}),
    ).toThrow(/Refusing to run a local backup/);
  });

  it("refuses unknown arguments instead of guessing local mode", () => {
    expect(() =>
      parseBackupCli(["node", "db-backup.mjs", "--owner-prod"], {}),
    ).toThrow(/owner-prod/);
  });
});
