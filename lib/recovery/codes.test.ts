import { describe, expect, it } from "vitest";
import {
  digestRecoveryCode,
  generateRecoveryCode,
  normalizeRecoveryCode,
} from "./codes";
import { configuredOwnerUserId, isConfiguredOwner } from "./owner";
import { decryptMfaSecret, encryptMfaSecret } from "./mfa-crypto";
import { generateTotpCode, generateTotpSecret, verifyTotpCode } from "./totp";

describe("recovery codes", () => {
  it("generates 8-digit codes and preserves leading zeros", () => {
    for (let i = 0; i < 40; i += 1) {
      const code = generateRecoveryCode();
      expect(code).toMatch(/^\d{8}$/);
    }
    expect(normalizeRecoveryCode("01234567")).toBe("01234567");
    expect(normalizeRecoveryCode("1234 5678")).toBe("12345678");
    expect(normalizeRecoveryCode("1234567")).toBeNull();
  });

  it("binds the digest to the account and request", () => {
    const secret = "a".repeat(32);
    const a = digestRecoveryCode("01234567", secret, "user-a", "req-a");
    const b = digestRecoveryCode("01234567", secret, "user-b", "req-a");
    const c = digestRecoveryCode("01234567", secret, "user-a", "req-b");
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(64);
  });
});

describe("owner authorization", () => {
  it("fails closed when the owner UUID is missing or invalid", () => {
    expect(configuredOwnerUserId("")).toBeNull();
    expect(configuredOwnerUserId("not-a-uuid")).toBeNull();
    expect(isConfiguredOwner("11111111-1111-4111-8111-111111111111", "")).toBe(false);
  });

  it("matches only the configured owner UUID", () => {
    const owner = "11111111-1111-4111-8111-111111111111";
    expect(isConfiguredOwner(owner, owner)).toBe(true);
    expect(isConfiguredOwner("22222222-2222-4222-8222-222222222222", owner)).toBe(false);
  });
});

describe("owner authenticator", () => {
  it("encrypts and decrypts the authenticator secret", () => {
    const secret = generateTotpSecret();
    const key = "m".repeat(32);
    const packed = encryptMfaSecret(secret, key);
    expect(packed).not.toContain(secret);
    expect(decryptMfaSecret(packed, key)).toBe(secret);
  });

  it("accepts a current TOTP and rejects replay of the same step", () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const token = generateTotpCode(secret, now);
    const first = verifyTotpCode(secret, token, null, now);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(verifyTotpCode(secret, token, first.step, now).ok).toBe(false);
  });

  it("rejects an incorrect or expired authenticator code", () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    expect(verifyTotpCode(secret, "000000", null, now).ok).toBe(false);
    const expired = generateTotpCode(secret, now - 90_000);
    expect(verifyTotpCode(secret, expired, null, now).ok).toBe(false);
  });
});
