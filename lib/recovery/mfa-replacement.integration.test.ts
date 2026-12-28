import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MFA_REPLACEMENT_TTL_MS } from "./constants";
import { decryptMfaSecret, encryptMfaSecret } from "./mfa-crypto";
import { hashRecoveryPassword } from "./password";
import {
  beginOwnerMfaEnrollment,
  beginOwnerMfaReplacement,
  cancelOwnerMfaReplacement,
  confirmOwnerMfaEnrollment,
  confirmOwnerMfaReplacement,
  issueRecoveryCode,
  loadOwnerDashboard,
  requestRecovery,
  type RecoveryDb,
} from "./service";
import { generateTotpCode } from "./totp";

function loadDevelopmentEnv() {
  const file = path.join(process.cwd(), ".env.development.local");
  if (!fs.existsSync(file)) return;
  for (const rawLine of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!rawLine || rawLine.trim().startsWith("#")) continue;
    const idx = rawLine.indexOf("=");
    if (idx < 1) continue;
    const key = rawLine.slice(0, idx);
    if (!process.env[key]) process.env[key] = rawLine.slice(idx + 1);
  }
}

loadDevelopmentEnv();

const secrets = {
  recoverySecret: "r".repeat(48),
  mfaSecret: "m".repeat(48),
  ownerUserId: null as string | null,
};

function wrap(client: Client): RecoveryDb {
  const query = async <T = Record<string, unknown>>(text: string, params?: unknown[]) => {
    const result = await client.query(text, params);
    return { rows: result.rows as T[], rowCount: result.rowCount };
  };
  return {
    query,
    async transaction(fn) {
      await client.query("begin");
      try {
        const value = await fn({ query });
        await client.query("commit");
        return value;
      } catch (err) {
        await client.query("rollback");
        throw err;
      }
    },
  };
}

async function connect(): Promise<Client> {
  const url = process.env.POSTGRES_URL ?? "";
  if (!url.includes("127.0.0.1:55432") || !url.includes("tasbihtrack_dev")) {
    throw new Error("Replacement tests refuse a non-isolated database.");
  }
  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();
  return client;
}

describe("phase 4B authenticator replacement authorization", () => {
  let client: Client;
  let other: Client;
  let db: RecoveryDb;
  let dbB: RecoveryDb;
  const created: string[] = [];
  const password = "owner-pass-1";
  let ownerId = "";
  let sessionA = "";
  let sessionB = "";
  let requestId = "";
  let original = "";
  let codes: string[] = [];

  async function user(prefix: string, hash: string) {
    const name = `${prefix}${crypto.randomBytes(3).toString("hex")}`;
    const result = await client.query(
      `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
       values ($1, $1, $2, '{}'::jsonb, $1, 'prefer_not_to_say') returning id`,
      [name, hash],
    );
    const id = String(result.rows[0].id);
    created.push(id);
    return { id, name };
  }

  async function session(userId: string) {
    const result = await client.query(
      `insert into sessions (user_id, token_hash, expires_at)
       values ($1, $2, now() + interval '1 day') returning id`,
      [userId, crypto.randomBytes(16).toString("hex")],
    );
    return String(result.rows[0].id);
  }

  const begin = (sessionId: string | null, emergencyCode?: string, on = db) =>
    beginOwnerMfaReplacement(on, { ownerUserId: ownerId, sessionId, password, emergencyCode, secrets });
  const confirm = (sessionId: string | null, secret: string, on = db) =>
    confirmOwnerMfaReplacement(on, {
      ownerUserId: ownerId,
      sessionId,
      password,
      totp: generateTotpCode(secret),
      secrets,
    });
  const cancel = (sessionId: string | null, on = db) =>
    cancelOwnerMfaReplacement(on, { ownerUserId: ownerId, sessionId, secrets });
  const issue = (secondFactor: string) =>
    issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password,
      secondFactor,
      identityConfirmed: true,
      secrets,
    });

  async function start(sessionId = sessionA, code = codes[0]!) {
    const result = await begin(sessionId, code);
    if (!result.ok) throw new Error(result.message);
    return result.secret;
  }

  async function state() {
    const result = await client.query(
      `select secret_ciphertext, replacement_secret_ciphertext, replacement_started_at
         from owner_mfa where user_id = $1`,
      [ownerId],
    );
    const row = result.rows[0];
    return {
      active: decryptMfaSecret(row.secret_ciphertext, secrets.mfaSecret),
      pending: row.replacement_secret_ciphertext as string | null,
      startedAt: row.replacement_started_at as Date | null,
    };
  }

  async function unusedCodes() {
    const result = await client.query(
      `select count(*)::int as n from owner_emergency_codes where user_id = $1 and consumed_at is null`,
      [ownerId],
    );
    return result.rows[0].n as number;
  }

  async function expectCleared() {
    const current = await state();
    expect(current.pending).toBeNull();
    expect(current.startedAt).toBeNull();
    expect(current.active).toBe(original);
  }

  beforeAll(async () => {
    client = await connect();
    other = await connect();
    db = wrap(client);
    dbB = wrap(other);
    const hash = await hashRecoveryPassword(password);
    ownerId = (await user("mo", hash)).id;
    secrets.ownerUserId = ownerId;
    const member = await user("mu", hash);
    await requestRecovery(db, { username: member.name, ip: "198.51.100.77", secrets });
    const request = await client.query(
      `select id from account_recovery_requests where user_id = $1`,
      [member.id],
    );
    requestId = String(request.rows[0].id);
  });

  beforeEach(async () => {
    await client.query(`delete from recovery_rate_events`);
    await client.query(`delete from owner_emergency_codes where user_id = $1`, [ownerId]);
    await client.query(`delete from owner_mfa where user_id = $1`, [ownerId]);
    await client.query(`delete from sessions where user_id = $1`, [ownerId]);
    sessionA = await session(ownerId);
    sessionB = await session(ownerId);
    const enrolled = await beginOwnerMfaEnrollment(db, { ownerUserId: ownerId, password, secrets });
    if (!enrolled.ok) throw new Error(enrolled.message);
    original = enrolled.secret;
    const confirmed = await confirmOwnerMfaEnrollment(db, {
      ownerUserId: ownerId,
      password,
      totp: generateTotpCode(original),
      secrets,
    });
    if (!confirmed.ok) throw new Error(confirmed.message);
    codes = confirmed.emergencyCodes;
    await client.query(`update owner_mfa set last_totp_step = null where user_id = $1`, [ownerId]);
  });

  afterAll(async () => {
    if (client) {
      await client.query(`delete from recovery_rate_events`);
      if (created.length) {
        await client.query(`delete from users where id = any($1::uuid[])`, [created]);
      }
      await client.end();
    }
    if (other) await other.end();
  });

  it("expires a pending replacement after a bounded window", async () => {
    expect(MFA_REPLACEMENT_TTL_MS).toBeGreaterThan(0);
    expect(MFA_REPLACEMENT_TTL_MS).toBeLessThanOrEqual(30 * 60 * 1000);
    const next = await start();
    await client.query(
      `update owner_mfa set replacement_started_at = now() - ($2::int * interval '1 millisecond')
        where user_id = $1`,
      [ownerId, MFA_REPLACEMENT_TTL_MS + 1000],
    );
    expect((await loadOwnerDashboard(db, ownerId, secrets, sessionA))?.replacementPending).toBe(false);
    await expectCleared();
    expect((await begin(sessionA)).ok).toBe(false);
    expect((await confirm(sessionA, next)).ok).toBe(false);
    await expectCleared();
  });

  it("refuses confirmation of an expired replacement even before a dashboard refresh", async () => {
    const next = await start();
    await client.query(
      `update owner_mfa set replacement_started_at = now() - interval '16 minutes' where user_id = $1`,
      [ownerId],
    );
    expect((await confirm(sessionA, next)).ok).toBe(false);
    await expectCleared();
  });

  it("does not let an unrelated session resume or confirm a pending replacement", async () => {
    const next = await start();
    const resumed = await begin(sessionB);
    expect(resumed.ok).toBe(false);
    expect(resumed).not.toHaveProperty("secret");
    expect((await begin(sessionB, codes[1])).ok).toBe(false);
    expect(await unusedCodes()).toBe(7);
    expect((await confirm(sessionB, next)).ok).toBe(false);
    expect((await begin(null)).ok).toBe(false);

    const foreign = await session(created[1]!);
    expect((await begin(foreign)).ok).toBe(false);

    const elsewhere = await loadOwnerDashboard(db, ownerId, secrets, sessionB);
    expect(elsewhere?.replacementPending).toBe(false);
    expect(elsewhere?.replacementElsewhere).toBe(true);
    const here = await loadOwnerDashboard(db, ownerId, secrets, sessionA);
    expect(here?.replacementPending).toBe(true);
    expect(here?.replacementElsewhere).toBe(false);

    const own = await begin(sessionA);
    expect(own.ok && own.secret).toBe(next);
    expect((await state()).active).toBe(original);
  });

  it("invalidates pending state on cancellation and keeps the consumed code used", async () => {
    const next = await start();
    expect((await cancel(sessionA)).ok).toBe(true);
    await expectCleared();
    expect((await begin(sessionA)).ok).toBe(false);
    expect((await confirm(sessionA, next)).ok).toBe(false);
    expect(await unusedCodes()).toBe(7);
    expect((await begin(sessionA, codes[0])).ok).toBe(false);
    expect((await issue(generateTotpCode(original))).ok).toBe(true);
  });

  it("keeps the original authenticator until confirmation and retires old emergency codes", async () => {
    const next = await start();
    expect((await issue(generateTotpCode(original))).ok).toBe(true);
    const confirmed = await confirm(sessionA, next);
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    const current = await state();
    expect(current.active).toBe(next);
    expect(current.pending).toBeNull();
    expect(await unusedCodes()).toBe(8);
    expect((await issue(codes[1]!)).ok).toBe(false);
    expect((await begin(sessionA, codes[2])).ok).toBe(false);
    await client.query(`update owner_mfa set last_totp_step = null where user_id = $1`, [ownerId]);
    expect((await issue(generateTotpCode(next))).ok).toBe(true);
    expect((await issue(confirmed.emergencyCodes[0]!)).ok).toBe(true);
  });

  it("allows only one of two concurrent replacement starts", async () => {
    const results = await Promise.all([begin(sessionA, codes[0]), begin(sessionB, codes[1], dbB)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await unusedCodes()).toBe(7);
    const winner = results[0].ok ? sessionA : sessionB;
    const loser = results[0].ok ? sessionB : sessionA;
    expect((await begin(loser)).ok).toBe(false);
    expect((await begin(winner)).ok).toBe(true);
  });

  it("consumes one code when the same session starts twice concurrently", async () => {
    const results = await Promise.all([begin(sessionA, codes[0]), begin(sessionA, codes[1], dbB)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await unusedCodes()).toBe(7);
  });

  it("confirms a replacement only once under concurrent confirmation", async () => {
    const next = await start();
    const results = await Promise.all([confirm(sessionA, next), confirm(sessionA, next, dbB)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect((await state()).active).toBe(next);
    expect(await unusedCodes()).toBe(8);
  });

  it("leaves a consistent state when confirmation races cancellation", async () => {
    const next = await start();
    const [confirmed, cancelled] = await Promise.all([confirm(sessionA, next), cancel(sessionA, dbB)]);
    expect(cancelled.ok).toBe(true);
    const current = await state();
    expect(current.pending).toBeNull();
    expect(current.active).toBe(confirmed.ok ? next : original);
    expect(await unusedCodes()).toBe(confirmed.ok ? 8 : 7);
  });

  it("invalidates pending authorization when the starting session is revoked", async () => {
    const next = await start();
    await client.query(`delete from sessions where id = $1`, [sessionA]);
    expect((await begin(sessionA)).ok).toBe(false);
    expect((await confirm(sessionA, next)).ok).toBe(false);
    expect((await cancel(sessionA)).ok).toBe(false);
    const dashboard = await loadOwnerDashboard(db, ownerId, secrets, sessionB);
    expect(dashboard?.replacementPending).toBe(false);
    expect(dashboard?.replacementElsewhere).toBe(false);
    await expectCleared();
    expect((await begin(sessionB)).ok).toBe(false);
    expect((await confirm(sessionB, next)).ok).toBe(false);
    expect((await begin(sessionB, codes[1])).ok).toBe(true);
  });

  it("invalidates pending authorization when the starting session expires", async () => {
    const next = await start();
    await client.query(
      `update sessions set created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
        where id = $1`,
      [sessionA],
    );
    expect((await confirm(sessionB, next)).ok).toBe(false);
    await expectCleared();
  });

  it("discards legacy replacement state that is not bound to a session", async () => {
    await client.query(
      `update owner_mfa set replacement_secret_ciphertext = $2, replacement_started_at = now()
        where user_id = $1`,
      [ownerId, encryptMfaSecret(original, secrets.mfaSecret)],
    );
    expect((await begin(sessionA)).ok).toBe(false);
    await expectCleared();
  });

  it("warns that starting replacement consumes an emergency code even if cancelled", () => {
    const ui = fs.readFileSync(
      path.join(process.cwd(), "components/profile/owner-account-management.tsx"),
      "utf8",
    );
    expect(ui).toContain("Starting replacement uses one emergency code immediately.");
    expect(ui).toContain("That code stays used even if you cancel.");
    const actions = fs.readFileSync(
      path.join(process.cwd(), "lib/server/actions/recovery-actions.ts"),
      "utf8",
    );
    expect(actions.match(/sessionId: await getCurrentSessionId\(\)/g)).toHaveLength(3);
  });
});
