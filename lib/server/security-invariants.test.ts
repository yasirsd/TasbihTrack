import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function read(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("login throttling and session controls", () => {
  it("limits failed sign-in by username rather than shared IP", () => {
    const src = read("lib/server/rate-limit.ts");
    expect(src).toMatch(/username_normalized/);
    expect(src).toMatch(/MAX_ATTEMPTS = 8/);
    expect(src).toMatch(/WINDOW_MINUTES = 15/);
    expect(src).not.toMatch(/\bip\b/);
  });

  it("keeps session cookies HttpOnly and SameSite=Lax", () => {
    const src = read("lib/server/session.ts");
    expect(src).toMatch(/httpOnly: true/);
    expect(src).toMatch(/sameSite: "lax"/);
    expect(src).toMatch(/secure: env\.isProduction/);
  });
});

describe("content security policy", () => {
  it("covers Next.js, appearance prepaint, PWA workers, and avatars", () => {
    const src = read("next.config.mjs");
    expect(src).toMatch(/default-src 'self'/);
    expect(src).toMatch(/script-src 'self' 'unsafe-inline'/);
    expect(src).toMatch(/style-src 'self' 'unsafe-inline'/);
    expect(src).toMatch(/img-src 'self' data: blob:/);
    expect(src).toMatch(/worker-src 'self' blob:/);
    expect(src).toMatch(/connect-src 'self'/);
    expect(src).toMatch(/manifest-src 'self'/);
    expect(src).toMatch(/frame-ancestors 'none'/);
    expect(src).not.toMatch(/"upgrade-insecure-requests"/);
    expect(src).not.toMatch(/nonce-/);
  });
});
