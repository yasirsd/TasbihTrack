import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateTotpCode } from "./totp";
import {
  beginOwnerMfaEnrollment,
  beginOwnerMfaReplacement,
  confirmOwnerMfaEnrollment,
  confirmOwnerMfaReplacement,
  dismissRecoveryRequest,
  issueRecoveryCode,
  loadOwnerDashboard,
  redeemRecoveryCode,
  requestRecovery,
  revokeRecoveryCode,
  type RecoveryDb,
} from "./service";
import { hashRecoveryPassword, verifyRecoveryPassword } from "./password";
import { GENERIC_REQUEST_MESSAGE } from "./constants";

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

function uniqueIp() {
  return `198.51.100.${crypto.randomInt(1, 250)}`;
}

function wrap(client: Client): RecoveryDb {
  return {
    async query<T = Record<string, unknown>>(text: string, params?: unknown[]) {
      const result = await client.query(text, params);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
    async transaction(fn) {
      await client.query("begin");
      try {
        const value = await fn({
          async query<T = Record<string, unknown>>(text: string, params?: unknown[]) {
            const result = await client.query(text, params);
            return { rows: result.rows as T[], rowCount: result.rowCount };
          },
        });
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
    throw new Error("Recovery tests refuse a non-isolated database.");
  }
  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();
  return client;
}

async function insertUser(client: Client, username: string, password: string) {
  const hash = await hashRecoveryPassword(password);
  const result = await client.query(
    `insert into users (username, username_normalized, password_hash, preferences, first_name, gender)
     values ($1, $1, $2, '{}'::jsonb, $3, 'prefer_not_to_say')
     returning id`,
    [username, hash, username],
  );
  return String(result.rows[0].id);
}

describe("phase 4A recovery security", () => {
  let client: Client;
  let db: RecoveryDb;
  const created: string[] = [];
  let ownerId = "";
  let userId = "";
  let otherId = "";
  const ownerName = `ao${crypto.randomBytes(3).toString("hex")}`;
  const userName = `au${crypto.randomBytes(3).toString("hex")}`;
  const otherName = `ax${crypto.randomBytes(3).toString("hex")}`;
  const ownerPassword = "owner-pass-1";
  const userPassword = "user-pass-1";
  let totpSecret = "";
  let ownerSession = "";
  let emergencyCodes: string[] = [];
  let emergencyIndex = 0;
  const nextEmergency = () => {
    const code = emergencyCodes[emergencyIndex];
    emergencyIndex += 1;
    if (!code) throw new Error("No remaining synthetic emergency code.");
    return code;
  };

  beforeAll(async () => {
    client = await connect();
    const present = await client.query(
      `select to_regclass('public.account_recovery_requests') as name`,
    );
    if (!present.rows[0]?.name) {
      await client.query(
        fs.readFileSync(path.join(process.cwd(), "supabase/migrations/0006_account_recovery.sql"), "utf8"),
      );
    }
    const replacement = await client.query(
      `select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'owner_mfa'
          and column_name = 'replacement_secret_ciphertext'`,
    );
    if (!replacement.rowCount) {
      await client.query(
        fs.readFileSync(
          path.join(process.cwd(), "supabase/migrations/0007_owner_mfa_replacement.sql"),
          "utf8",
        ),
      );
    }
    db = wrap(client);
    await client.query(`delete from recovery_rate_events`);
    ownerId = await insertUser(client, ownerName, ownerPassword);
    userId = await insertUser(client, userName, userPassword);
    otherId = await insertUser(client, otherName, "other-pass-1");
    created.push(ownerId, userId, otherId);
    secrets.ownerUserId = ownerId;
    const session = await client.query(
      `insert into sessions (user_id, token_hash, expires_at)
       values ($1, $2, now() + interval '1 day') returning id`,
      [ownerId, crypto.randomBytes(16).toString("hex")],
    );
    ownerSession = String(session.rows[0].id);

    const tracker = await client.query(
      `insert into trackers (user_id, name, target_count) values ($1, 'Keep history', 100) returning id`,
      [userId],
    );
    await client.query(
      `insert into progress_entries (user_id, tracker_id, amount, entry_date) values ($1, $2, 9, '2026-12-02')`,
      [userId, tracker.rows[0].id],
    );
    await client.query(
      `insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')`,
      [userId, crypto.randomBytes(16).toString("hex")],
    );

    const begin = await beginOwnerMfaEnrollment(db, {
      ownerUserId: ownerId,
      password: ownerPassword,
      secrets,
    });
    if (!begin.ok) throw new Error(begin.message);
    totpSecret = begin.secret;
    const confirm = await confirmOwnerMfaEnrollment(db, {
      ownerUserId: ownerId,
      password: ownerPassword,
      totp: generateTotpCode(begin.secret),
      secrets,
    });
    if (!confirm.ok) throw new Error(confirm.message);
    emergencyCodes = confirm.emergencyCodes;
  });

  afterAll(async () => {
    if (client) {
      if (created.length) {
        await client.query(`delete from users where id = any($1::uuid[])`, [created]);
      }
      await client.end();
    }
  });

  it("fails closed when owner configuration is absent", async () => {
    const missing = { ...secrets, ownerUserId: null };
    const requested = await requestRecovery(db, {
      username: userName,
      ip: uniqueIp(),
      secrets: missing,
    });
    expect(requested.ok).toBe(true);
    expect(requested.message).toBe(GENERIC_REQUEST_MESSAGE);
    const dashboard = await loadOwnerDashboard(db, ownerId, missing);
    expect(dashboard).toBeNull();
    const issued = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId: crypto.randomUUID(),
      password: ownerPassword,
      secondFactor: "000000",
      identityConfirmed: true,
      secrets: missing,
    });
    expect(issued.ok).toBe(false);
  });

  it("refuses privileged actions for a non-owner", async () => {
    expect(await loadOwnerDashboard(db, userId, secrets)).toBeNull();
    const dismissed = await dismissRecoveryRequest(db, {
      ownerUserId: userId,
      requestId: crypto.randomUUID(),
      secrets,
    });
    expect(dismissed.ok).toBe(false);
    const revoked = await revokeRecoveryCode(db, {
      ownerUserId: userId,
      requestId: crypto.randomUUID(),
      secrets,
    });
    expect(revoked.ok).toBe(false);
    const replaced = await beginOwnerMfaReplacement(db, {
      ownerUserId: userId,
      sessionId: ownerSession,
      password: userPassword,
      emergencyCode: "AAAA-BBBB",
      secrets,
    });
    expect(replaced.ok).toBe(false);
  });

  async function readyCurrentTotp() {
    await client.query(`delete from recovery_rate_events`);
    await client.query(`update owner_mfa set last_totp_step = null where user_id = $1`, [ownerId]);
  }

  it("issues a recovery code with a current TOTP and rejects replay or a wrong code", async () => {
    await readyCurrentTotp();
    await requestRecovery(db, { username: userName, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests where user_id = $1 and status = 'pending'`,
      [userId],
    );
    const requestId = String(pending.rows[0].id);

    const wrong = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: "000000",
      identityConfirmed: true,
      secrets,
    });
    expect(wrong.ok).toBe(false);

    const token = generateTotpCode(totpSecret);
    const issued = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: token,
      identityConfirmed: true,
      secrets,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    const replay = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: token,
      identityConfirmed: true,
      secrets,
    });
    expect(replay.ok).toBe(false);

    const stored = await client.query(
      `select code_digest from account_recovery_codes
        where user_id = $1 and consumed_at is null and revoked_at is null`,
      [userId],
    );
    expect(stored.rows[0].code_digest).not.toBe(issued.code);

    const revoked = await revokeRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      secrets,
    });
    expect(revoked.ok).toBe(true);
    const afterRevoke = await redeemRecoveryCode(db, {
      username: userName,
      code: issued.code,
      newPassword: "after-revoke",
      ip: uniqueIp(),
      secrets,
    });
    expect(afterRevoke.ok).toBe(false);
  });

  it("issues with an emergency code, rejects reuse, and preserves identity after reset", async () => {
    await client.query(`delete from recovery_rate_events`);
    await requestRecovery(db, { username: userName, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests where user_id = $1 and status = 'pending'`,
      [userId],
    );
    const requestId = String(pending.rows[0].id);
    const emergency = nextEmergency();
    const issued = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: emergency,
      identityConfirmed: true,
      secrets,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    const reuse = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: emergency,
      identityConfirmed: true,
      secrets,
    });
    expect(reuse.ok).toBe(false);

    const reset = await redeemRecoveryCode(db, {
      username: userName,
      code: issued.code,
      newPassword: "user-pass-2",
      ip: uniqueIp(),
      secrets,
    });
    expect(reset.ok).toBe(true);

    const user = await client.query(
      `select id, password_hash, username from users where id = $1`,
      [userId],
    );
    expect(user.rows[0].id).toBe(userId);
    expect(user.rows[0].username).toBe(userName);
    expect(await verifyRecoveryPassword("user-pass-2", user.rows[0].password_hash)).toBe(true);
    const sessions = await client.query(`select id from sessions where user_id = $1`, [userId]);
    expect(sessions.rowCount).toBe(0);
    const entries = await client.query(
      `select amount from progress_entries where user_id = $1 and amount = 9`,
      [userId],
    );
    expect(entries.rowCount).toBe(1);
    const trackers = await client.query(`select id from trackers where user_id = $1`, [userId]);
    expect(trackers.rowCount).toBe(1);
  });

  it("replaces the authenticator only after the new code is confirmed", async () => {
    await client.query(`delete from recovery_rate_events`);
    const oldSecret = totpSecret;
    const started = await beginOwnerMfaReplacement(db, {
      ownerUserId: ownerId,
      sessionId: ownerSession,
      password: ownerPassword,
      emergencyCode: nextEmergency(),
      secrets,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.secret).not.toBe(oldSecret);

    const stillOld = await client.query(
      `select secret_ciphertext, replacement_secret_ciphertext, pending
         from owner_mfa where user_id = $1`,
      [ownerId],
    );
    expect(stillOld.rows[0].pending).toBe(false);
    expect(stillOld.rows[0].replacement_secret_ciphertext).toBeTruthy();

    const badConfirm = await confirmOwnerMfaReplacement(db, {
      ownerUserId: ownerId,
      sessionId: ownerSession,
      password: ownerPassword,
      totp: "000000",
      secrets,
    });
    expect(badConfirm.ok).toBe(false);

    const confirmed = await confirmOwnerMfaReplacement(db, {
      ownerUserId: ownerId,
      sessionId: ownerSession,
      password: ownerPassword,
      totp: generateTotpCode(started.secret),
      secrets,
    });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    expect(confirmed.emergencyCodes).toHaveLength(8);
    totpSecret = started.secret;
    emergencyCodes = confirmed.emergencyCodes;
    emergencyIndex = 0;

    await requestRecovery(db, { username: otherName, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests where user_id = $1 and status = 'pending'`,
      [otherId],
    );
    const requestId = String(pending.rows[0].id);
    const oldTotp = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: generateTotpCode(oldSecret),
      identityConfirmed: true,
      secrets,
    });
    expect(oldTotp.ok).toBe(false);

    const next = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: nextEmergency(),
      identityConfirmed: true,
      secrets,
    });
    expect(next.ok).toBe(true);
  });

  it("resumes a pending replacement without consuming another emergency code", async () => {
    await client.query(`delete from recovery_rate_events`);
    const started = await beginOwnerMfaReplacement(db, {
      ownerUserId: ownerId,
      sessionId: ownerSession,
      password: ownerPassword,
      emergencyCode: nextEmergency(),
      secrets,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const unusedBefore = await client.query(
      `select count(*)::int as n from owner_emergency_codes
        where user_id = $1 and consumed_at is null`,
      [ownerId],
    );
    const resumed = await beginOwnerMfaReplacement(db, {
      ownerUserId: ownerId,
      sessionId: ownerSession,
      password: ownerPassword,
      secrets,
    });
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.secret).toBe(started.secret);
    const unusedAfter = await client.query(
      `select count(*)::int as n from owner_emergency_codes
        where user_id = $1 and consumed_at is null`,
      [ownerId],
    );
    expect(unusedAfter.rows[0].n).toBe(unusedBefore.rows[0].n);
    const confirmed = await confirmOwnerMfaReplacement(db, {
      ownerUserId: ownerId,
      sessionId: ownerSession,
      password: ownerPassword,
      totp: generateTotpCode(started.secret),
      secrets,
    });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    totpSecret = started.secret;
    emergencyCodes = confirmed.emergencyCodes;
    emergencyIndex = 0;
  });

  it("serializes concurrent emergency-code use", async () => {
    await client.query(`delete from recovery_rate_events`);
    await requestRecovery(db, { username: otherName, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests
        where user_id = $1 and status in ('pending', 'code_issued')`,
      [otherId],
    );
    const requestId = String(pending.rows[0].id);
    const emergency = nextEmergency();
    const clientB = await connect();
    try {
      const dbB = wrap(clientB);
      const [a, b] = await Promise.all([
        issueRecoveryCode(db, {
          ownerUserId: ownerId,
          requestId,
          password: ownerPassword,
          secondFactor: emergency,
          identityConfirmed: true,
          secrets,
        }),
        issueRecoveryCode(dbB, {
          ownerUserId: ownerId,
          requestId,
          password: ownerPassword,
          secondFactor: emergency,
          identityConfirmed: true,
          secrets,
        }),
      ]);
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    } finally {
      await clientB.end();
    }
  });

  it("keeps persistent owner reauthentication limits across failed attempts", async () => {
    await client.query(`delete from recovery_rate_events`);
    await requestRecovery(db, { username: otherName, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests
        where user_id = $1 and status in ('pending', 'code_issued')`,
      [otherId],
    );
    const requestId = String(pending.rows[0].id);
    let limited = false;
    for (let i = 0; i < 6; i += 1) {
      const result = await issueRecoveryCode(db, {
        ownerUserId: ownerId,
        requestId,
        password: "wrong-password",
        secondFactor: "000000",
        identityConfirmed: true,
        secrets,
      });
      if (!result.ok && /wait/i.test(result.message)) limited = true;
    }
    expect(limited).toBe(true);
  });
});
