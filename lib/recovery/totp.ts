import { Secret, TOTP } from "otpauth";

const ISSUER = "1011 Tracker";
const PERIOD = 30;
const DIGITS = 6;
const WINDOW = 1;

export function generateTotpSecret(): string {
  return new Secret({ size: 20 }).base32;
}

export function totpAuthUri(secretBase32: string, username: string): string {
  const totp = new TOTP({
    issuer: ISSUER,
    label: username,
    algorithm: "SHA1",
    digits: DIGITS,
    period: PERIOD,
    secret: Secret.fromBase32(secretBase32),
  });
  return totp.toString();
}

export function currentTotpStep(timestamp = Date.now()): number {
  return TOTP.counter({ period: PERIOD, timestamp });
}

export function verifyTotpCode(
  secretBase32: string,
  token: string,
  lastStep: number | null,
  timestamp = Date.now(),
): { ok: true; step: number } | { ok: false } {
  const cleaned = String(token ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return { ok: false };
  const delta = TOTP.validate({
    token: cleaned,
    secret: Secret.fromBase32(secretBase32),
    algorithm: "SHA1",
    digits: DIGITS,
    period: PERIOD,
    timestamp,
    window: WINDOW,
  });
  if (delta === null) return { ok: false };
  const step = currentTotpStep(timestamp) + delta;
  if (lastStep !== null && step <= lastStep) return { ok: false };
  return { ok: true, step };
}

export function generateTotpCode(secretBase32: string, timestamp = Date.now()): string {
  return TOTP.generate({
    secret: Secret.fromBase32(secretBase32),
    algorithm: "SHA1",
    digits: DIGITS,
    period: PERIOD,
    timestamp,
  });
}
