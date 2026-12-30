import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(path.join(process.cwd(), "lib/server/session.ts"), "utf8");

describe("session lookup performance invariants", () => {
  it("does not load password_hash during ordinary session reads", () => {
    const start = src.indexOf("export const getCurrentUser");
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf("export async function requireUser"));
    expect(body).not.toMatch(/password_hash/);
    expect(body).toMatch(/u\.avatar_config/);
  });

  it("throttles last_seen_at writes and memoizes within one request", () => {
    expect(src).toMatch(/from "react"/);
    expect(src).toMatch(/export const getCurrentUser = cache\(/);
    expect(src).toMatch(/15 minutes/);
    expect(src).toMatch(/last_seen_at < now\(\) - \(\$2\)::interval/);
  });

  it("clears the session cookie with the same path and flags used at sign-in", () => {
    const start = src.indexOf("export async function destroyCurrentSession");
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf("export async function destroyAllOtherSessions"));
    expect(body).toMatch(/path: "\/"/);
    expect(body).toMatch(/httpOnly: true/);
    expect(body).toMatch(/sameSite: "lax"/);
    expect(body).toMatch(/maxAge: 0/);
  });

  it("keeps password_hash available for credential changes", () => {
    const auth = readFileSync(
      path.join(process.cwd(), "lib/server/actions/auth-actions.ts"),
      "utf8",
    );
    expect(auth).toMatch(/select password_hash from users where id = \$1/);
  });
});
