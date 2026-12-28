import {
  EMERGENCY_CODE_COUNT,
  GENERIC_RATE_LIMIT_ERROR,
  GENERIC_REDEEM_ERROR,
  GENERIC_REQUEST_MESSAGE,
  OWNER_REAUTH_LIMIT,
  OWNER_REAUTH_WINDOW_MS,
  RECOVERY_CODE_MAX_FAILURES,
  RECOVERY_CODE_TTL_MS,
  REDEEM_LIMIT_PER_IP,
  REDEEM_WINDOW_MS,
  REQUEST_LIMIT_PER_IP,
  REQUEST_LIMIT_PER_USERNAME,
  REQUEST_WINDOW_MS,
} from "./constants";
import {
  digestEmergencyCode,
  digestRecoveryCode,
  digestSubject,
  generateEmergencyCode,
  generateRecoveryCode,
  normalizeEmergencyCode,
  normalizeRecoveryCode,
} from "./codes";
import { decryptMfaSecret, encryptMfaSecret } from "./mfa-crypto";
import { configuredOwnerUserId, isConfiguredOwner } from "./owner";
import { hashRecoveryPassword, verifyRecoveryPassword } from "./password";
import { generateTotpSecret, totpAuthUri, verifyTotpCode } from "./totp";

export type QueryResult<T = Record<string, unknown>> = {
  rows: T[];
  rowCount: number | null;
};

export type RecoveryClient = {
  query: <T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ) => Promise<QueryResult<T>>;
};

export type RecoveryDb = RecoveryClient & {
  transaction: <T>(fn: (tx: RecoveryClient) => Promise<T>) => Promise<T>;
};

export type RecoverySecrets = {
  recoverySecret: string;
  mfaSecret: string;
  ownerUserId: string | null;
};

export type PublicRecoveryResult = {
  ok: boolean;
  message: string;
};

export type RedeemResult = {
  ok: boolean;
  message: string;
};

export type OwnerDashboardRequest = {
  id: string;
  username: string;
  firstName: string | null;
  avatarConfig: unknown;
  status: string;
  requestedAt: string;
  codeExpiresAt: string | null;
  failedAttempts: number | null;
};

export type OwnerDashboard = {
  pendingCount: number;
  mfaEnrolled: boolean;
  replacementPending: boolean;
  requests: OwnerDashboardRequest[];
  activity: Array<{
    id: string;
    eventType: string;
    username: string | null;
    occurredAt: string;
  }>;
};

function secretsReady(secrets: RecoverySecrets): boolean {
  return (
    secrets.recoverySecret.length >= 32 &&
    secrets.mfaSecret.length >= 32 &&
    Boolean(secrets.ownerUserId)
  );
}

async function recordRate(
  db: RecoveryClient,
  scope: string,
  subjectHash: string,
  success: boolean,
) {
  await db.query(
    `insert into recovery_rate_events (scope, subject_hash, success) values ($1, $2, $3)`,
    [scope, subjectHash, success],
  );
}

async function countRate(
  db: RecoveryClient,
  scope: string,
  subjectHash: string,
  windowMs: number,
  failuresOnly: boolean,
): Promise<number> {
  const result = await db.query<{ count: string }>(
    `select count(*)::text as count
       from recovery_rate_events
      where scope = $1
        and subject_hash = $2
        and created_at > now() - ($3 || ' milliseconds')::interval
        ${failuresOnly ? "and success = false" : ""}`,
    [scope, subjectHash, String(windowMs)],
  );
  return Number(result.rows[0]?.count ?? 0);
}

async function audit(
  db: RecoveryClient,
  eventType: string,
  fields: {
    userId?: string | null;
    requestId?: string | null;
    actorUserId?: string | null;
    detail?: Record<string, unknown>;
  },
) {
  await db.query(
    `insert into account_recovery_events (event_type, user_id, request_id, actor_user_id, detail)
     values ($1, $2, $3, $4, $5::jsonb)`,
    [
      eventType,
      fields.userId ?? null,
      fields.requestId ?? null,
      fields.actorUserId ?? null,
      JSON.stringify(fields.detail ?? {}),
    ],
  );
}

async function expireStale(db: RecoveryClient) {
  await db.query(
    `update account_recovery_codes
        set revoked_at = now()
      where consumed_at is null
        and revoked_at is null
        and expires_at <= now()`,
  );
  await db.query(
    `update account_recovery_requests
        set status = 'expired', resolved_at = coalesce(resolved_at, now())
      where status = 'code_issued'
        and not exists (
          select 1 from account_recovery_codes c
           where c.request_id = account_recovery_requests.id
             and c.consumed_at is null
             and c.revoked_at is null
             and c.expires_at > now()
        )`,
  );
  await db.query(
    `delete from recovery_rate_events where created_at < now() - interval '2 days'`,
  );
  await db.query(
    `delete from account_recovery_events where occurred_at < now() - interval '90 days'`,
  );
}

export async function requestRecovery(
  db: RecoveryDb,
  input: { username: string; ip: string; secrets: RecoverySecrets },
): Promise<PublicRecoveryResult> {
  if (!secretsReady(input.secrets)) {
    return { ok: true, message: GENERIC_REQUEST_MESSAGE };
  }
  const username = input.username.trim().toLowerCase();
  const userHash = digestSubject(username, input.secrets.recoverySecret, "request_user");
  const ipHash = digestSubject(input.ip || "unknown", input.secrets.recoverySecret, "request_ip");

  return db.transaction(async (tx) => {
    await expireStale(tx);
    const userCount = await countRate(tx, "request_user", userHash, REQUEST_WINDOW_MS, false);
    const ipCount = await countRate(tx, "request_ip", ipHash, REQUEST_WINDOW_MS, false);
    if (userCount >= REQUEST_LIMIT_PER_USERNAME || ipCount >= REQUEST_LIMIT_PER_IP) {
      return { ok: false, message: GENERIC_RATE_LIMIT_ERROR };
    }
    await recordRate(tx, "request_user", userHash, true);
    await recordRate(tx, "request_ip", ipHash, true);

    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      return { ok: true, message: GENERIC_REQUEST_MESSAGE };
    }

    const user = await tx.query<{ id: string }>(
      `select id from users where username_normalized = $1 limit 1`,
      [username],
    );
    const row = user.rows[0];
    if (!row || isConfiguredOwner(row.id, input.secrets.ownerUserId ?? undefined)) {
      return { ok: true, message: GENERIC_REQUEST_MESSAGE };
    }

    const open = await tx.query<{ id: string }>(
      `select id from account_recovery_requests
        where user_id = $1 and status in ('pending', 'code_issued')
        limit 1
        for update`,
      [row.id],
    );
    if (open.rows[0]) {
      return { ok: true, message: GENERIC_REQUEST_MESSAGE };
    }

    const inserted = await tx.query<{ id: string }>(
      `insert into account_recovery_requests (user_id, status)
       values ($1, 'pending')
       returning id`,
      [row.id],
    );
    await audit(tx, "request_created", {
      userId: row.id,
      requestId: inserted.rows[0]?.id ?? null,
    });
    return { ok: true, message: GENERIC_REQUEST_MESSAGE };
  });
}

async function requireOwnerMfa(
  tx: RecoveryClient,
  ownerUserId: string,
  password: string,
  secondFactor: string,
  secrets: RecoverySecrets,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const ownerHash = digestSubject(ownerUserId, secrets.recoverySecret, "owner_reauth");
  const failures = await countRate(tx, "owner_reauth", ownerHash, OWNER_REAUTH_WINDOW_MS, true);
  if (failures >= OWNER_REAUTH_LIMIT) {
    return { ok: false, message: GENERIC_RATE_LIMIT_ERROR };
  }

  const user = await tx.query<{ password_hash: string }>(
    `select password_hash from users where id = $1 limit 1 for update`,
    [ownerUserId],
  );
  const hash = user.rows[0]?.password_hash;
  const passwordOk = hash ? await verifyRecoveryPassword(password, hash) : false;
  if (!passwordOk) {
    await recordRate(tx, "owner_reauth", ownerHash, false);
    return { ok: false, message: "Owner authentication failed." };
  }

  const mfa = await tx.query<{
    secret_ciphertext: string;
    pending: boolean;
    last_totp_step: string | number | null;
  }>(
    `select secret_ciphertext, pending, last_totp_step
       from owner_mfa where user_id = $1 limit 1 for update`,
    [ownerUserId],
  );
  const mfaRow = mfa.rows[0];
  if (!mfaRow || mfaRow.pending) {
    await recordRate(tx, "owner_reauth", ownerHash, false);
    return { ok: false, message: "Enroll and confirm an authenticator before this action." };
  }

  const secret = decryptMfaSecret(mfaRow.secret_ciphertext, secrets.mfaSecret);
  const lastStep =
    mfaRow.last_totp_step === null || mfaRow.last_totp_step === undefined
      ? null
      : Number(mfaRow.last_totp_step);
  const totp = verifyTotpCode(secret, secondFactor, lastStep);
  if (totp.ok) {
    await tx.query(`update owner_mfa set last_totp_step = $2 where user_id = $1`, [
      ownerUserId,
      totp.step,
    ]);
    await recordRate(tx, "owner_reauth", ownerHash, true);
    return { ok: true };
  }

  const emergency = normalizeEmergencyCode(secondFactor);
  if (emergency) {
    const digest = digestEmergencyCode(emergency, secrets.recoverySecret, ownerUserId);
    const consumed = await tx.query<{ id: string }>(
      `update owner_emergency_codes
          set consumed_at = now()
        where user_id = $1
          and code_digest = $2
          and consumed_at is null
        returning id`,
      [ownerUserId, digest],
    );
    if (consumed.rows[0]) {
      await audit(tx, "emergency_code_used", { userId: ownerUserId, actorUserId: ownerUserId });
      await recordRate(tx, "owner_reauth", ownerHash, true);
      return { ok: true };
    }
  }

  await recordRate(tx, "owner_reauth", ownerHash, false);
  return { ok: false, message: "Owner authentication failed." };
}

export async function loadOwnerDashboard(
  db: RecoveryDb,
  ownerUserId: string,
  secrets: RecoverySecrets,
): Promise<OwnerDashboard | null> {
  if (!isConfiguredOwner(ownerUserId, secrets.ownerUserId ?? undefined)) return null;
  return db.transaction(async (tx) => {
    await expireStale(tx);
    const mfa = await tx.query<{
      pending: boolean;
      replacement_secret_ciphertext: string | null;
    }>(
      `select pending, replacement_secret_ciphertext
         from owner_mfa where user_id = $1 limit 1`,
      [ownerUserId],
    );
    const requests = await tx.query<{
      id: string;
      username: string;
      first_name: string | null;
      avatar_config: unknown;
      status: string;
      requested_at: string;
      code_expires_at: string | null;
      failed_attempts: number | null;
    }>(
      `select r.id, u.username, u.first_name, u.avatar_config, r.status, r.requested_at,
              c.expires_at as code_expires_at, c.failed_attempts
         from account_recovery_requests r
         join users u on u.id = r.user_id
         left join account_recovery_codes c
           on c.request_id = r.id
          and c.consumed_at is null
          and c.revoked_at is null
        where r.requested_at > now() - interval '14 days'
        order by
          case r.status when 'pending' then 0 when 'code_issued' then 1 else 2 end,
          r.requested_at desc
        limit 40`,
    );
    const activity = await tx.query<{
      id: string;
      event_type: string;
      username: string | null;
      occurred_at: string;
    }>(
      `select e.id, e.event_type, u.username, e.occurred_at
         from account_recovery_events e
         left join users u on u.id = e.user_id
        order by e.occurred_at desc
        limit 40`,
    );
    const pendingCount = requests.rows.filter(
      (row) => row.status === "pending" || row.status === "code_issued",
    ).length;
    return {
      pendingCount,
      mfaEnrolled: Boolean(mfa.rows[0] && !mfa.rows[0].pending),
      replacementPending: Boolean(mfa.rows[0]?.replacement_secret_ciphertext),
      requests: requests.rows.map((row) => ({
        id: row.id,
        username: row.username,
        firstName: row.first_name,
        avatarConfig: row.avatar_config,
        status: row.status,
        requestedAt: String(row.requested_at),
        codeExpiresAt: row.code_expires_at ? String(row.code_expires_at) : null,
        failedAttempts: row.failed_attempts,
      })),
      activity: activity.rows.map((row) => ({
        id: row.id,
        eventType: row.event_type,
        username: row.username,
        occurredAt: String(row.occurred_at),
      })),
    };
  });
}

export async function pendingOwnerCount(
  db: RecoveryClient,
  ownerUserId: string,
  secrets: RecoverySecrets,
): Promise<number> {
  if (!isConfiguredOwner(ownerUserId, secrets.ownerUserId ?? undefined)) return 0;
  const result = await db.query<{ count: string }>(
    `select count(*)::text as count
       from account_recovery_requests
      where status in ('pending', 'code_issued')`,
  );
  return Number(result.rows[0]?.count ?? 0);
}

export async function beginOwnerMfaEnrollment(
  db: RecoveryDb,
  input: {
    ownerUserId: string;
    password: string;
    secrets: RecoverySecrets;
  },
): Promise<
  | { ok: true; secret: string; uri: string }
  | { ok: false; message: string }
> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  return db.transaction(async (tx) => {
    const user = await tx.query<{ password_hash: string; username: string }>(
      `select password_hash, username from users where id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    const row = user.rows[0];
    if (!row || !(await verifyRecoveryPassword(input.password, row.password_hash))) {
      return { ok: false, message: "Owner authentication failed." };
    }
    const existing = await tx.query<{ pending: boolean }>(
      `select pending from owner_mfa where user_id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    if (existing.rows[0] && !existing.rows[0].pending) {
      return { ok: false, message: "Authenticator enrollment is already active." };
    }
    const secret = generateTotpSecret();
    const ciphertext = encryptMfaSecret(secret, input.secrets.mfaSecret);
    await tx.query(
      `insert into owner_mfa (user_id, secret_ciphertext, pending, activated_at, last_totp_step)
       values ($1, $2, true, null, null)
       on conflict (user_id) do update
         set secret_ciphertext = excluded.secret_ciphertext,
             pending = true,
             activated_at = null,
             last_totp_step = null`,
      [input.ownerUserId, ciphertext],
    );
    await audit(tx, "owner_mfa_enrolled", {
      userId: input.ownerUserId,
      actorUserId: input.ownerUserId,
    });
    return { ok: true, secret, uri: totpAuthUri(secret, row.username) };
  });
}

export async function confirmOwnerMfaEnrollment(
  db: RecoveryDb,
  input: {
    ownerUserId: string;
    password: string;
    totp: string;
    secrets: RecoverySecrets;
  },
): Promise<
  | { ok: true; emergencyCodes: string[] }
  | { ok: false; message: string }
> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  return db.transaction(async (tx) => {
    const user = await tx.query<{ password_hash: string }>(
      `select password_hash from users where id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    if (
      !user.rows[0] ||
      !(await verifyRecoveryPassword(input.password, user.rows[0].password_hash))
    ) {
      return { ok: false, message: "Owner authentication failed." };
    }
    const mfa = await tx.query<{ secret_ciphertext: string; pending: boolean }>(
      `select secret_ciphertext, pending from owner_mfa where user_id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    const row = mfa.rows[0];
    if (!row || !row.pending) {
      return { ok: false, message: "Start authenticator enrollment first." };
    }
    const secret = decryptMfaSecret(row.secret_ciphertext, input.secrets.mfaSecret);
    const verified = verifyTotpCode(secret, input.totp, null);
    if (!verified.ok) {
      return { ok: false, message: "Authenticator code was not accepted." };
    }
    await tx.query(
      `update owner_mfa
          set pending = false, activated_at = now(), last_totp_step = $2
        where user_id = $1`,
      [input.ownerUserId, verified.step],
    );
    await tx.query(`delete from owner_emergency_codes where user_id = $1`, [input.ownerUserId]);
    const codes: string[] = [];
    for (let i = 0; i < EMERGENCY_CODE_COUNT; i += 1) {
      const code = generateEmergencyCode();
      codes.push(code);
      await tx.query(
        `insert into owner_emergency_codes (user_id, code_digest) values ($1, $2)`,
        [input.ownerUserId, digestEmergencyCode(code, input.secrets.recoverySecret, input.ownerUserId)],
      );
    }
    await audit(tx, "owner_mfa_confirmed", {
      userId: input.ownerUserId,
      actorUserId: input.ownerUserId,
    });
    await audit(tx, "emergency_codes_issued", {
      userId: input.ownerUserId,
      actorUserId: input.ownerUserId,
      detail: { count: EMERGENCY_CODE_COUNT },
    });
    return { ok: true, emergencyCodes: codes };
  });
}

export async function issueRecoveryCode(
  db: RecoveryDb,
  input: {
    ownerUserId: string;
    requestId: string;
    password: string;
    secondFactor: string;
    identityConfirmed: boolean;
    secrets: RecoverySecrets;
  },
): Promise<
  | { ok: true; code: string; expiresAt: string; username: string }
  | { ok: false; message: string }
> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  if (!input.identityConfirmed) {
    return {
      ok: false,
      message: "Confirm that you independently verified this person through a known contact.",
    };
  }
  return db.transaction(async (tx) => {
    await expireStale(tx);
    const auth = await requireOwnerMfa(
      tx,
      input.ownerUserId,
      input.password,
      input.secondFactor,
      input.secrets,
    );
    if (!auth.ok) return auth;

    const request = await tx.query<{
      id: string;
      user_id: string;
      status: string;
      username: string;
    }>(
      `select r.id, r.user_id, r.status, u.username
         from account_recovery_requests r
         join users u on u.id = r.user_id
        where r.id = $1
        limit 1
        for update of r`,
      [input.requestId],
    );
    const row = request.rows[0];
    if (!row || (row.status !== "pending" && row.status !== "code_issued")) {
      return { ok: false, message: "That recovery request is no longer open." };
    }
    if (isConfiguredOwner(row.user_id, input.secrets.ownerUserId ?? undefined)) {
      return { ok: false, message: "The owner account cannot be reset through this workflow." };
    }

    await tx.query(
      `update account_recovery_codes
          set revoked_at = now()
        where user_id = $1
          and consumed_at is null
          and revoked_at is null`,
      [row.user_id],
    );

    const code = generateRecoveryCode();
    const expiresAt = new Date(Date.now() + RECOVERY_CODE_TTL_MS).toISOString();
    await tx.query(
      `insert into account_recovery_codes
         (request_id, user_id, code_digest, expires_at)
       values ($1, $2, $3, $4)`,
      [
        row.id,
        row.user_id,
        digestRecoveryCode(code, input.secrets.recoverySecret, row.user_id, row.id),
        expiresAt,
      ],
    );
    await tx.query(
      `update account_recovery_requests set status = 'code_issued' where id = $1`,
      [row.id],
    );
    await audit(tx, "code_issued", {
      userId: row.user_id,
      requestId: row.id,
      actorUserId: input.ownerUserId,
    });
    return { ok: true, code, expiresAt, username: row.username };
  });
}

export async function dismissRecoveryRequest(
  db: RecoveryDb,
  input: { ownerUserId: string; requestId: string; secrets: RecoverySecrets },
): Promise<{ ok: boolean; message: string }> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  return db.transaction(async (tx) => {
    const request = await tx.query<{ id: string; user_id: string; status: string }>(
      `select id, user_id, status from account_recovery_requests where id = $1 limit 1 for update`,
      [input.requestId],
    );
    const row = request.rows[0];
    if (!row || (row.status !== "pending" && row.status !== "code_issued")) {
      return { ok: false, message: "That recovery request is no longer open." };
    }
    await tx.query(
      `update account_recovery_codes
          set revoked_at = now()
        where request_id = $1 and consumed_at is null and revoked_at is null`,
      [row.id],
    );
    await tx.query(
      `update account_recovery_requests
          set status = 'dismissed', resolved_at = now()
        where id = $1`,
      [row.id],
    );
    await audit(tx, "request_dismissed", {
      userId: row.user_id,
      requestId: row.id,
      actorUserId: input.ownerUserId,
    });
    return { ok: true, message: "Request dismissed." };
  });
}

export async function revokeRecoveryCode(
  db: RecoveryDb,
  input: { ownerUserId: string; requestId: string; secrets: RecoverySecrets },
): Promise<{ ok: boolean; message: string }> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  return db.transaction(async (tx) => {
    const request = await tx.query<{ id: string; user_id: string; status: string }>(
      `select id, user_id, status from account_recovery_requests where id = $1 limit 1 for update`,
      [input.requestId],
    );
    const row = request.rows[0];
    if (!row || row.status !== "code_issued") {
      return { ok: false, message: "There is no active recovery code to revoke." };
    }
    await tx.query(
      `update account_recovery_codes
          set revoked_at = now()
        where request_id = $1 and consumed_at is null and revoked_at is null`,
      [row.id],
    );
    await tx.query(
      `update account_recovery_requests set status = 'pending' where id = $1`,
      [row.id],
    );
    await audit(tx, "code_revoked", {
      userId: row.user_id,
      requestId: row.id,
      actorUserId: input.ownerUserId,
    });
    return { ok: true, message: "Recovery code revoked." };
  });
}

export async function redeemRecoveryCode(
  db: RecoveryDb,
  input: {
    username: string;
    code: string;
    newPassword: string;
    ip: string;
    secrets: RecoverySecrets;
  },
): Promise<RedeemResult> {
  if (!secretsReady(input.secrets)) {
    return { ok: false, message: GENERIC_REDEEM_ERROR };
  }
  const username = input.username.trim().toLowerCase();
  const code = normalizeRecoveryCode(input.code);
  const ipHash = digestSubject(input.ip || "unknown", input.secrets.recoverySecret, "redeem_ip");

  return db.transaction(async (tx) => {
    await expireStale(tx);
    const ipFailures = await countRate(tx, "redeem_ip", ipHash, REDEEM_WINDOW_MS, true);
    if (ipFailures >= REDEEM_LIMIT_PER_IP) {
      return { ok: false, message: GENERIC_RATE_LIMIT_ERROR };
    }

    const fail = async (userId?: string | null, requestId?: string | null) => {
      await recordRate(tx, "redeem_ip", ipHash, false);
      await audit(tx, "redeem_failed", { userId: userId ?? null, requestId: requestId ?? null });
      return { ok: false, message: GENERIC_REDEEM_ERROR };
    };

    if (!code || !/^[a-z0-9_]{3,20}$/.test(username)) {
      return fail();
    }

    const user = await tx.query<{ id: string; password_hash: string }>(
      `select id, password_hash from users where username_normalized = $1 limit 1 for update`,
      [username],
    );
    const account = user.rows[0];
    if (!account || isConfiguredOwner(account.id, input.secrets.ownerUserId ?? undefined)) {
      return fail();
    }

    const request = await tx.query<{ id: string }>(
      `select id from account_recovery_requests
        where user_id = $1 and status = 'code_issued'
        limit 1
        for update`,
      [account.id],
    );
    const open = request.rows[0];
    if (!open) return fail(account.id);

    const active = await tx.query<{
      id: string;
      code_digest: string;
      expires_at: string;
      failed_attempts: number;
    }>(
      `select id, code_digest, expires_at, failed_attempts
         from account_recovery_codes
        where request_id = $1
          and user_id = $2
          and consumed_at is null
          and revoked_at is null
        limit 1
        for update`,
      [open.id, account.id],
    );
    const token = active.rows[0];
    if (!token) return fail(account.id, open.id);

    const expired = new Date(token.expires_at).getTime() <= Date.now();
    const locked = Number(token.failed_attempts) >= RECOVERY_CODE_MAX_FAILURES;
    const expected = digestRecoveryCode(
      code,
      input.secrets.recoverySecret,
      account.id,
      open.id,
    );
    const matches = expected === token.code_digest;

    if (expired || locked || !matches) {
      const nextAttempts = Math.min(
        RECOVERY_CODE_MAX_FAILURES,
        Number(token.failed_attempts) + 1,
      );
      await tx.query(
        `update account_recovery_codes set failed_attempts = $2 where id = $1`,
        [token.id, nextAttempts],
      );
      if (expired) {
        await tx.query(
          `update account_recovery_codes set revoked_at = now() where id = $1 and revoked_at is null`,
          [token.id],
        );
        await tx.query(
          `update account_recovery_requests
              set status = 'expired', resolved_at = now()
            where id = $1`,
          [open.id],
        );
        await audit(tx, "code_expired", { userId: account.id, requestId: open.id });
      }
      return fail(account.id, open.id);
    }

    const nextHash = await hashRecoveryPassword(input.newPassword);
    await tx.query(`update users set password_hash = $1 where id = $2`, [nextHash, account.id]);
    await tx.query(
      `update account_recovery_codes
          set consumed_at = now()
        where id = $1 and consumed_at is null`,
      [token.id],
    );
    await tx.query(
      `update account_recovery_codes
          set revoked_at = now()
        where user_id = $1
          and id <> $2
          and consumed_at is null
          and revoked_at is null`,
      [account.id, token.id],
    );
    await tx.query(
      `update account_recovery_requests
          set status = 'completed', resolved_at = now()
        where id = $1`,
      [open.id],
    );
    await tx.query(`delete from sessions where user_id = $1`, [account.id]);
    await recordRate(tx, "redeem_ip", ipHash, true);
    await audit(tx, "redeem_succeeded", {
      userId: account.id,
      requestId: open.id,
    });
    return { ok: true, message: "Password updated. Sign in with your new password." };
  });
}

async function issueEmergencyCodes(
  tx: RecoveryClient,
  ownerUserId: string,
  recoverySecret: string,
): Promise<string[]> {
  await tx.query(`delete from owner_emergency_codes where user_id = $1`, [ownerUserId]);
  const codes: string[] = [];
  for (let i = 0; i < EMERGENCY_CODE_COUNT; i += 1) {
    const code = generateEmergencyCode();
    codes.push(code);
    await tx.query(`insert into owner_emergency_codes (user_id, code_digest) values ($1, $2)`, [
      ownerUserId,
      digestEmergencyCode(code, recoverySecret, ownerUserId),
    ]);
  }
  return codes;
}

export async function beginOwnerMfaReplacement(
  db: RecoveryDb,
  input: {
    ownerUserId: string;
    password: string;
    emergencyCode?: string;
    secrets: RecoverySecrets;
  },
): Promise<{ ok: true; secret: string; uri: string } | { ok: false; message: string }> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  if (!secretsReady(input.secrets)) {
    return { ok: false, message: "Not authorized." };
  }
  return db.transaction(async (tx) => {
    const ownerHash = digestSubject(input.ownerUserId, input.secrets.recoverySecret, "owner_reauth");
    const failures = await countRate(tx, "owner_reauth", ownerHash, OWNER_REAUTH_WINDOW_MS, true);
    if (failures >= OWNER_REAUTH_LIMIT) {
      return { ok: false, message: GENERIC_RATE_LIMIT_ERROR };
    }

    const user = await tx.query<{ password_hash: string; username: string }>(
      `select password_hash, username from users where id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    const row = user.rows[0];
    if (!row || !(await verifyRecoveryPassword(input.password, row.password_hash))) {
      await recordRate(tx, "owner_reauth", ownerHash, false);
      return { ok: false, message: "Owner authentication failed." };
    }

    const mfa = await tx.query<{
      pending: boolean;
      replacement_secret_ciphertext: string | null;
    }>(
      `select pending, replacement_secret_ciphertext
         from owner_mfa where user_id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    if (!mfa.rows[0] || mfa.rows[0].pending) {
      return { ok: false, message: "Enroll and confirm an authenticator before replacing it." };
    }

    if (mfa.rows[0].replacement_secret_ciphertext) {
      const secret = decryptMfaSecret(
        mfa.rows[0].replacement_secret_ciphertext,
        input.secrets.mfaSecret,
      );
      await recordRate(tx, "owner_reauth", ownerHash, true);
      return { ok: true, secret, uri: totpAuthUri(secret, row.username) };
    }

    const emergency = normalizeEmergencyCode(input.emergencyCode ?? "");
    if (!emergency) {
      await recordRate(tx, "owner_reauth", ownerHash, false);
      return { ok: false, message: "Owner authentication failed." };
    }
    const digest = digestEmergencyCode(emergency, input.secrets.recoverySecret, input.ownerUserId);
    const consumed = await tx.query<{ id: string }>(
      `update owner_emergency_codes
          set consumed_at = now()
        where user_id = $1
          and code_digest = $2
          and consumed_at is null
        returning id`,
      [input.ownerUserId, digest],
    );
    if (!consumed.rows[0]) {
      await recordRate(tx, "owner_reauth", ownerHash, false);
      return { ok: false, message: "Owner authentication failed." };
    }

    const secret = generateTotpSecret();
    const ciphertext = encryptMfaSecret(secret, input.secrets.mfaSecret);
    await tx.query(
      `update owner_mfa
          set replacement_secret_ciphertext = $2,
              replacement_started_at = now()
        where user_id = $1`,
      [input.ownerUserId, ciphertext],
    );
    await audit(tx, "emergency_code_used", {
      userId: input.ownerUserId,
      actorUserId: input.ownerUserId,
    });
    await audit(tx, "owner_mfa_replacement_started", {
      userId: input.ownerUserId,
      actorUserId: input.ownerUserId,
    });
    await recordRate(tx, "owner_reauth", ownerHash, true);
    return { ok: true, secret, uri: totpAuthUri(secret, row.username) };
  });
}

export async function confirmOwnerMfaReplacement(
  db: RecoveryDb,
  input: {
    ownerUserId: string;
    password: string;
    totp: string;
    secrets: RecoverySecrets;
  },
): Promise<{ ok: true; emergencyCodes: string[] } | { ok: false; message: string }> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  if (!secretsReady(input.secrets)) {
    return { ok: false, message: "Not authorized." };
  }
  return db.transaction(async (tx) => {
    const ownerHash = digestSubject(input.ownerUserId, input.secrets.recoverySecret, "owner_reauth");
    const failures = await countRate(tx, "owner_reauth", ownerHash, OWNER_REAUTH_WINDOW_MS, true);
    if (failures >= OWNER_REAUTH_LIMIT) {
      return { ok: false, message: GENERIC_RATE_LIMIT_ERROR };
    }
    const user = await tx.query<{ password_hash: string }>(
      `select password_hash from users where id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    if (
      !user.rows[0] ||
      !(await verifyRecoveryPassword(input.password, user.rows[0].password_hash))
    ) {
      await recordRate(tx, "owner_reauth", ownerHash, false);
      return { ok: false, message: "Owner authentication failed." };
    }
    const mfa = await tx.query<{
      pending: boolean;
      replacement_secret_ciphertext: string | null;
    }>(
      `select pending, replacement_secret_ciphertext
         from owner_mfa where user_id = $1 limit 1 for update`,
      [input.ownerUserId],
    );
    const row = mfa.rows[0];
    if (!row || row.pending || !row.replacement_secret_ciphertext) {
      return { ok: false, message: "Start authenticator replacement first." };
    }
    const secret = decryptMfaSecret(row.replacement_secret_ciphertext, input.secrets.mfaSecret);
    const verified = verifyTotpCode(secret, input.totp, null);
    if (!verified.ok) {
      await recordRate(tx, "owner_reauth", ownerHash, false);
      return { ok: false, message: "Authenticator code was not accepted." };
    }
    await tx.query(
      `update owner_mfa
          set secret_ciphertext = replacement_secret_ciphertext,
              replacement_secret_ciphertext = null,
              replacement_started_at = null,
              pending = false,
              activated_at = now(),
              last_totp_step = $2
        where user_id = $1`,
      [input.ownerUserId, verified.step],
    );
    const codes = await issueEmergencyCodes(tx, input.ownerUserId, input.secrets.recoverySecret);
    await audit(tx, "owner_mfa_replaced", {
      userId: input.ownerUserId,
      actorUserId: input.ownerUserId,
    });
    await audit(tx, "emergency_codes_issued", {
      userId: input.ownerUserId,
      actorUserId: input.ownerUserId,
      detail: { count: EMERGENCY_CODE_COUNT },
    });
    await recordRate(tx, "owner_reauth", ownerHash, true);
    return { ok: true, emergencyCodes: codes };
  });
}

export async function cancelOwnerMfaReplacement(
  db: RecoveryDb,
  input: { ownerUserId: string; secrets: RecoverySecrets },
): Promise<{ ok: boolean; message: string }> {
  if (!isConfiguredOwner(input.ownerUserId, input.secrets.ownerUserId ?? undefined)) {
    return { ok: false, message: "Not authorized." };
  }
  return db.transaction(async (tx) => {
    await tx.query(
      `update owner_mfa
          set replacement_secret_ciphertext = null,
              replacement_started_at = null
        where user_id = $1`,
      [input.ownerUserId],
    );
    return { ok: true, message: "Authenticator replacement cancelled." };
  });
}

export function ownerConfigured(secrets: RecoverySecrets): boolean {
  return Boolean(configuredOwnerUserId(secrets.ownerUserId ?? undefined));
}
