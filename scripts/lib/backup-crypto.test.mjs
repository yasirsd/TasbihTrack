import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  decryptFile,
  encryptFile,
  verifyEncryptedArchive,
} from "./backup-crypto.mjs";

describe("backup encryption", () => {
  it("round-trips plaintext and rejects a wrong passphrase", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "1011-backup-"));
    const plain = path.join(dir, "sample.dump");
    const enc = path.join(dir, "sample.dump.enc");
    fs.writeFileSync(plain, "synthetic-backup-bytes");
    encryptFile(plain, enc, "correct-horse-battery");
    expect(verifyEncryptedArchive(enc, "correct-horse-battery").bytes).toBeGreaterThan(0);
    expect(decryptFile(enc, "correct-horse-battery").toString("utf8")).toBe(
      "synthetic-backup-bytes",
    );
    expect(() => decryptFile(enc, "wrong-passphrase")).toThrow(
      /Archive authentication failed/,
    );
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("round-trips a passphrase with spaces and special characters", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "1011-backup-"));
    const plain = path.join(dir, "sample.dump");
    const enc = path.join(dir, "sample.dump.enc");
    const passphrase = "Correct Horse  battery!#1";
    fs.writeFileSync(plain, "synthetic-backup-bytes");
    encryptFile(plain, enc, passphrase);
    expect(decryptFile(enc, passphrase).toString("utf8")).toBe("synthetic-backup-bytes");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("rejects a truncated archive", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "1011-backup-"));
    const enc = path.join(dir, "truncated.dump.enc");
    fs.writeFileSync(enc, "1011BK1short");
    expect(() => verifyEncryptedArchive(enc, "correct-horse-battery")).toThrow(/truncated/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
