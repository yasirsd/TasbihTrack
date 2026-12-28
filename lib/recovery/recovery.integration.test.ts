import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
import { generateTotpCode } from "./totp";
import {
  beginOwnerMfaEnrollment,
  confirmOwnerMfaEnrollment,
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

loadDevelopmentEnv();

const secrets = {
  recoverySecret: "r".repeat(48),
  mfaSecret: "m".repeat(48),
  ownerUserId: null as string | null,
};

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

function uniqueIp() {
  return `203.0.113.${crypto.randomInt(1, 250)}`;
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

describe("account recovery integration", () => {
  let client: Client;
  let db: RecoveryDb;
  const created: string[] = [];
  let ownerId = "";
  let userId = "";
  let otherId = "";
  const ownerName = `ro${crypto.randomBytes(3).toString("hex")}`;
  const userName = `ru${crypto.randomBytes(3).toString("hex")}`;
  const otherName = `rx${crypto.randomBytes(3).toString("hex")}`;
  const ownerPassword = "owner-pass-1";
  const userPassword = "user-pass-1";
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
      const sql = fs.readFileSync(
        path.join(process.cwd(), "supabase/migrations/0006_account_recovery.sql"),
        "utf8",
      );
      await client.query(sql);
    }
    const replacement = await client.query(
      `select 1
         from information_schema.columns
        where table_schema = 'public'
          and table_name = 'owner_mfa'
          and column_name = 'replacement_secret_ciphertext'`,
    );
    if (!replacement.rowCount) {
      const sql = fs.readFileSync(
        path.join(process.cwd(), "supabase/migrations/0007_owner_mfa_replacement.sql"),
        "utf8",
      );
      await client.query(sql);
    }
    db = wrap(client);
    await client.query(`delete from recovery_rate_events`);
    ownerId = await insertUser(client, ownerName, ownerPassword);
    userId = await insertUser(client, userName, userPassword);
    otherId = await insertUser(client, otherName, "other-pass-1");
    created.push(ownerId, userId, otherId);
    secrets.ownerUserId = ownerId;

    const tracker = await client.query(
      `insert into trackers (user_id, name, target_count) values ($1, 'Keep history', 100) returning id`,
      [userId],
    );
    await client.query(
      `insert into progress_entries (user_id, tracker_id, amount, entry_date) values ($1, $2, 7, '2026-12-01')`,
      [userId, tracker.rows[0].id],
    );
    await client.query(
      `insert into sessions (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')`,
      [userId, crypto.randomBytes(16).toString("hex")],
    );
  });

  afterAll(async () => {
    if (client) {
      if (created.length) {
        await client.query(`delete from users where id = any($1::uuid[])`, [created]);
      }
      await client.end();
    }
  });

  it("returns a generic confirmation for unknown usernames", async () => {
    const unknown = `zz${crypto.randomBytes(3).toString("hex")}`;
    const result = await requestRecovery(db, {
      username: unknown,
      ip: uniqueIp(),
      secrets,
    });
    expect(result.ok).toBe(true);
    expect(result.message).toBe(GENERIC_REQUEST_MESSAGE);
    const rows = await client.query(
      `select id from account_recovery_requests where user_id = $1`,
      [userId],
    );
    expect(rows.rowCount).toBe(0);
  });

  it("creates a request for an eligible account and ignores duplicates", async () => {
    const first = await requestRecovery(db, {
      username: userName,
      ip: uniqueIp(),
      secrets,
    });
    const second = await requestRecovery(db, {
      username: userName,
      ip: uniqueIp(),
      secrets,
    });
    expect(first.message).toBe(GENERIC_REQUEST_MESSAGE);
    expect(second.message).toBe(GENERIC_REQUEST_MESSAGE);
    const rows = await client.query(
      `select status from account_recovery_requests where user_id = $1`,
      [userId],
    );
    expect(rows.rowCount).toBe(1);
    expect(rows.rows[0].status).toBe("pending");
  });

  it("does not create a recovery request for the owner account", async () => {
    const result = await requestRecovery(db, {
      username: ownerName,
      ip: uniqueIp(),
      secrets,
    });
    expect(result.message).toBe(GENERIC_REQUEST_MESSAGE);
    const rows = await client.query(
      `select id from account_recovery_requests where user_id = $1`,
      [ownerId],
    );
    expect(rows.rowCount).toBe(0);
  });

  it("rate-limits repeated recovery requests", async () => {
    const name = `rl${crypto.randomBytes(3).toString("hex")}`;
    const id = await insertUser(client, name, "limit-pass");
    created.push(id);
    let limited = false;
    for (let i = 0; i < 5; i += 1) {
      const result = await requestRecovery(db, {
        username: name,
        ip: uniqueIp(),
        secrets,
      });
      if (!result.ok) limited = true;
    }
    expect(limited).toBe(true);
  });

  it("refuses owner dashboard access for a non-owner", async () => {
    const dashboard = await loadOwnerDashboard(db, userId, secrets);
    expect(dashboard).toBeNull();
  });

  it("enrolls MFA, issues a code, and resets the password without changing history", async () => {
    const begin = await beginOwnerMfaEnrollment(db, {
      ownerUserId: ownerId,
      password: ownerPassword,
      secrets,
    });
    expect(begin.ok).toBe(true);
    if (!begin.ok) return;
    const confirm = await confirmOwnerMfaEnrollment(db, {
      ownerUserId: ownerId,
      password: ownerPassword,
      totp: generateTotpCode(begin.secret),
      secrets,
    });
    expect(confirm.ok).toBe(true);
    if (!confirm.ok) return;
    expect(confirm.emergencyCodes).toHaveLength(8);
    emergencyCodes = confirm.emergencyCodes;

    const pending = await client.query(
      `select id from account_recovery_requests where user_id = $1 and status = 'pending'`,
      [userId],
    );
    const requestId = String(pending.rows[0].id);

    const denied = await issueRecoveryCode(db, {
      ownerUserId: userId,
      requestId,
      password: userPassword,
      secondFactor: "000000",
      identityConfirmed: true,
      secrets,
    });
    expect(denied.ok).toBe(false);

    const issued = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: nextEmergency(),
      identityConfirmed: true,
      secrets,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(issued.code).toMatch(/^\d{8}$/);

    const stored = await client.query(
      `select code_digest from account_recovery_codes where user_id = $1 and consumed_at is null and revoked_at is null`,
      [userId],
    );
    expect(stored.rows[0].code_digest).not.toBe(issued.code);
    expect(String(stored.rows[0].code_digest)).toHaveLength(64);

    const replayRequest = await requestRecovery(db, {
      username: userName,
      ip: uniqueIp(),
      secrets,
    });
    expect(replayRequest.ok).toBe(true);
    const stillActive = await client.query(
      `select id from account_recovery_codes where user_id = $1 and consumed_at is null and revoked_at is null`,
      [userId],
    );
    expect(stillActive.rowCount).toBe(1);

    const bad = await redeemRecoveryCode(db, {
      username: userName,
      code: "00000000",
      newPassword: "new-pass-99",
      ip: uniqueIp(),
      secrets,
    });
    expect(bad.ok).toBe(false);
    const attempts = await client.query(
      `select failed_attempts from account_recovery_codes where user_id = $1 and consumed_at is null`,
      [userId],
    );
    expect(Number(attempts.rows[0].failed_attempts)).toBeGreaterThan(0);

    const other = await redeemRecoveryCode(db, {
      username: otherName,
      code: issued.code,
      newPassword: "new-pass-99",
      ip: uniqueIp(),
      secrets,
    });
    expect(other.ok).toBe(false);

    const reset = await redeemRecoveryCode(db, {
      username: userName,
      code: issued.code,
      newPassword: "new-pass-99",
      ip: uniqueIp(),
      secrets,
    });
    expect(reset.ok).toBe(true);

    const user = await client.query(`select id, password_hash from users where id = $1`, [userId]);
    expect(user.rows[0].id).toBe(userId);
    expect(await verifyRecoveryPassword("new-pass-99", user.rows[0].password_hash)).toBe(true);
    expect(await verifyRecoveryPassword(userPassword, user.rows[0].password_hash)).toBe(false);

    const sessions = await client.query(`select id from sessions where user_id = $1`, [userId]);
    expect(sessions.rowCount).toBe(0);
    const entries = await client.query(
      `select amount from progress_entries where user_id = $1 and amount = 7`,
      [userId],
    );
    expect(entries.rowCount).toBe(1);

    const reuse = await redeemRecoveryCode(db, {
      username: userName,
      code: issued.code,
      newPassword: "another-pass",
      ip: uniqueIp(),
      secrets,
    });
    expect(reuse.ok).toBe(false);
  });

  it("rejects expired and revoked codes and concurrent double redemption", async () => {
    await requestRecovery(db, { username: otherName, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests where user_id = $1 and status = 'pending'`,
      [otherId],
    );
    const requestId = String(pending.rows[0].id);
    const issued = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: nextEmergency(),
      identityConfirmed: true,
      secrets,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    await revokeRecoveryCode(db, { ownerUserId: ownerId, requestId, secrets });
    const revoked = await redeemRecoveryCode(db, {
      username: otherName,
      code: issued.code,
      newPassword: "other-new-1",
      ip: uniqueIp(),
      secrets,
    });
    expect(revoked.ok).toBe(false);

    const reissue = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId,
      password: ownerPassword,
      secondFactor: nextEmergency(),
      identityConfirmed: true,
      secrets,
    });
    expect(reissue.ok).toBe(true);
    if (!reissue.ok) return;

    await client.query(
      `update account_recovery_codes
          set created_at = now() - interval '20 minutes',
              expires_at = now() - interval '1 minute'
        where user_id = $1 and consumed_at is null and revoked_at is null`,
      [otherId],
    );
    const expired = await redeemRecoveryCode(db, {
      username: otherName,
      code: reissue.code,
      newPassword: "other-new-2",
      ip: uniqueIp(),
      secrets,
    });
    expect(expired.ok).toBe(false);

    await requestRecovery(db, { username: otherName, ip: uniqueIp(), secrets });
    const again = await client.query(
      `select id from account_recovery_requests where user_id = $1 and status = 'pending'`,
      [otherId],
    );
    const nextId = String(again.rows[0].id);
    const fresh = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId: nextId,
      password: ownerPassword,
      secondFactor: nextEmergency(),
      identityConfirmed: true,
      secrets,
    });
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;

    const clientB = await connect();
    try {
      const dbB = wrap(clientB);
      const [a, b] = await Promise.all([
        redeemRecoveryCode(db, {
          username: otherName,
          code: fresh.code,
          newPassword: "other-new-3",
          ip: uniqueIp(),
          secrets,
        }),
        redeemRecoveryCode(dbB, {
          username: otherName,
          code: fresh.code,
          newPassword: "other-new-4",
          ip: uniqueIp(),
          secrets,
        }),
      ]);
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    } finally {
      await clientB.end();
    }
  });

  it("locks a code after five failed attempts", async () => {
    const name = `rf${crypto.randomBytes(3).toString("hex")}`;
    const id = await insertUser(client, name, "fail-pass");
    created.push(id);
    await requestRecovery(db, { username: name, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests where user_id = $1 and status = 'pending'`,
      [id],
    );
    const issued = await issueRecoveryCode(db, {
      ownerUserId: ownerId,
      requestId: String(pending.rows[0].id),
      password: ownerPassword,
      secondFactor: nextEmergency(),
      identityConfirmed: true,
      secrets,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    for (let i = 0; i < 5; i += 1) {
      const fail = await redeemRecoveryCode(db, {
        username: name,
        code: "11111111",
        newPassword: "fail-new",
        ip: uniqueIp(),
        secrets,
      });
      expect(fail.ok).toBe(false);
    }
    const locked = await redeemRecoveryCode(db, {
      username: name,
      code: issued.code,
      newPassword: "fail-new",
      ip: uniqueIp(),
      secrets,
    });
    expect(locked.ok).toBe(false);
  });

  it("lets the owner dismiss a request", async () => {
    const name = `rd${crypto.randomBytes(3).toString("hex")}`;
    const id = await insertUser(client, name, "dismiss-pass");
    created.push(id);
    await requestRecovery(db, { username: name, ip: uniqueIp(), secrets });
    const pending = await client.query(
      `select id from account_recovery_requests where user_id = $1`,
      [id],
    );
    const dismissed = await dismissRecoveryRequest(db, {
      ownerUserId: ownerId,
      requestId: String(pending.rows[0].id),
      secrets,
    });
    expect(dismissed.ok).toBe(true);
  });
});

describe("offline queue preservation contract", () => {
  it("does not clear pending writes during password recovery", () => {
    const reset = fs.readFileSync(path.join(process.cwd(), "lib/recovery/service.ts"), "utf8");
    const actions = fs.readFileSync(
      path.join(process.cwd(), "lib/server/actions/recovery-actions.ts"),
      "utf8",
    );
    expect(reset).not.toMatch(/clearQueueForUser/);
    expect(actions).not.toMatch(/clearQueueForUser/);
    expect(reset).not.toMatch(/localStorage|sessionStorage/);
    expect(actions).not.toMatch(/localStorage|sessionStorage/);
  });

  it("keeps pending writes bound to the signed-in user", () => {
    const cache = fs.readFileSync(path.join(process.cwd(), "lib/cache/local-cache.ts"), "utf8");
    const data = fs.readFileSync(
      path.join(process.cwd(), "components/data/data-context.tsx"),
      "utf8",
    );
    expect(cache).toMatch(/getAllFromIndex\("write_queue", "by_user", userId\)/);
    expect(data).not.toMatch(/clearQueueForUser/);
  });

  it("keeps recovery pages uncached and recovery UI free of browser secret storage", () => {
    const config = fs.readFileSync(path.join(process.cwd(), "next.config.mjs"), "utf8");
    const ui = [
      "components/recovery/recover-form.tsx",
      "components/recovery/reset-form.tsx",
      "components/profile/owner-account-management.tsx",
    ]
      .map((file) => fs.readFileSync(path.join(process.cwd(), file), "utf8"))
      .join("\n");
    expect(config).toMatch(/source: "\/recover"[\s\S]*Cache-Control[\s\S]*no-store/);
    expect(config).toMatch(/source: "\/recover\/:path\*"[\s\S]*Cache-Control[\s\S]*no-store/);
    expect(ui).not.toMatch(/localStorage|sessionStorage/);
  });
});
