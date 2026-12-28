import crypto from "node:crypto";
import { RECOVERY_CODE_LENGTH } from "./constants";

const EMERGENCY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateRecoveryCode(): string {
  const value = crypto.randomInt(0, 10 ** RECOVERY_CODE_LENGTH);
  return String(value).padStart(RECOVERY_CODE_LENGTH, "0");
}

export function normalizeRecoveryCode(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\s+/g, "");
  if (!/^\d{8}$/.test(digits)) return null;
  return digits;
}

export function digestRecoveryCode(
  code: string,
  secret: string,
  userId: string,
  requestId: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`recovery:${userId}:${requestId}:${code}`)
    .digest("hex");
}

export function digestSubject(value: string, secret: string, scope: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`subject:${scope}:${value}`)
    .digest("hex");
}

export function generateEmergencyCode(): string {
  const bytes = crypto.randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i += 1) {
    out += EMERGENCY_ALPHABET[bytes[i]! % EMERGENCY_ALPHABET.length];
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

export function normalizeEmergencyCode(raw: string): string | null {
  const compact = String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (compact.length !== 8) return null;
  if (![...compact].every((ch) => EMERGENCY_ALPHABET.includes(ch))) return null;
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

export function digestEmergencyCode(code: string, secret: string, userId: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`emergency:${userId}:${code}`)
    .digest("hex");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  if (left.length === 0 || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}
