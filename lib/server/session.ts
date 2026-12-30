import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import crypto from "node:crypto";
import { query, queryOne, withTransaction } from "./db";
import { env } from "./env";
import type { PoolClient } from "pg";

const COOKIE_NAME = "tt_sid";
const REMEMBERED_TTL_DAYS = 60;
/** Server-side maximum for non-remembered sessions (idle logout). */
const SESSION_TTL_DAYS = 1;

interface DbSession {
  id: string;
  user_id: string;
  expires_at: string;
  touch_due: boolean;
  remembered: boolean;
}

interface DbUser {
  id: string;
  username: string;
  preferences: Record<string, unknown>;
  first_name: string | null;
  last_name: string | null;
  gender: string | null;
  avatar_config: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

/** Avoid writing last_seen_at on every authenticated request. */
const LAST_SEEN_WRITE_INTERVAL_SQL = "15 minutes";

export interface AuthenticatedUser {
  expiresAt?: number;
  id: string;
  username: string;
  createdAt: string;
  updatedAt: string;
  preferences: Record<string, unknown>;
  firstName: string | null;
  lastName: string | null;
  gender: "male" | "female" | "prefer_not_to_say" | null;
  avatarConfig: Record<string, unknown> | null;
}

function hashToken(token: string): string {
  const secret = env.sessionSecret;
  return crypto.createHmac("sha256", secret).update(token).digest("hex");
}

function generateToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/**
 * Cookie options.
 *  - When `remember` is true, we set an `expires` date so the cookie
 *    persists across browser restarts (~60 days).
 *  - When `remember` is false, we omit `expires` → the browser treats it
 *    as a session cookie (cleared on browser close). We also expire it
 *    server-side after `SESSION_TTL_DAYS` for idle timeout.
 */
function cookieOptions(expires: Date, remember: boolean) {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax" as const,
    path: "/",
    ...(remember ? { expires } : {}),
  };
}

export async function createSession(
  userId: string,
  options?: { rememberMe?: boolean; client?: PoolClient },
): Promise<number | undefined> {
  const remember = options?.rememberMe ?? true;
  const client = options?.client;
  const token = generateToken();
  const tokenHash = hashToken(token);
  const ttlDays = remember ? REMEMBERED_TTL_DAYS : SESSION_TTL_DAYS;
  const expires = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
  const ua = (await headers()).get("user-agent")?.slice(0, 400) ?? null;

  const exec = client
    ? client.query.bind(client)
    : async (text: string, params: unknown[]) => {
        return { rows: await query(text, params) };
      };

  await exec(
    `insert into sessions (user_id, token_hash, user_agent, expires_at)
     values ($1, $2, $3, $4)`,
    [userId, tokenHash, ua, expires.toISOString()],
  );

  const jar = await cookies();
  jar.set(COOKIE_NAME, token, cookieOptions(expires, remember));
  return remember ? expires.getTime() : undefined;
}

export async function destroyCurrentSession(): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (raw) {
    await query(`delete from sessions where token_hash = $1`, [hashToken(raw)]);
  }
  // Match the attributes used when the cookie was set so browsers drop it.
  jar.set(COOKIE_NAME, "", {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  });
}

export async function destroyAllOtherSessions(userId: string): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (raw) {
    await query(
      `delete from sessions where user_id = $1 and token_hash <> $2`,
      [userId, hashToken(raw)],
    );
  } else {
    await query(`delete from sessions where user_id = $1`, [userId]);
  }
}

export const getCurrentUser = cache(async (): Promise<AuthenticatedUser | null> => {
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (!raw) return null;
  const tokenHash = hashToken(raw);
  const row = await queryOne<DbSession & { user: DbUser }>(
    `select s.id, s.user_id, s.expires_at,
            s.expires_at > s.created_at + interval '2 days' as remembered,
            s.last_seen_at < now() - ($2)::interval as touch_due,
            u.id as u_id, u.username,
            u.preferences, u.created_at as u_created_at, u.updated_at as u_updated_at,
            u.first_name, u.last_name, u.gender, u.avatar_config
       from sessions s
       join users u on u.id = s.user_id
      where s.token_hash = $1
        and s.expires_at > now()
      limit 1`,
    [tokenHash, LAST_SEEN_WRITE_INTERVAL_SQL],
  );
  if (!row) return null;
  if (row.touch_due) void query(
    `update sessions
        set last_seen_at = now()
      where token_hash = $1
        and last_seen_at < now() - ($2)::interval`,
    [tokenHash, LAST_SEEN_WRITE_INTERVAL_SQL],
  ).catch(() => undefined);

  const u = row as unknown as Record<string, unknown>;
  const gender = u.gender as AuthenticatedUser["gender"];
  return {
    id: String(u.u_id),
    expiresAt: row.remembered ? new Date(row.expires_at).getTime() : undefined,
    username: String(u.username),
    createdAt: String(u.u_created_at),
    updatedAt: String(u.u_updated_at),
    preferences: (u.preferences as Record<string, unknown>) ?? {},
    firstName: (u.first_name as string | null) ?? null,
    lastName: (u.last_name as string | null) ?? null,
    gender: gender ?? null,
    avatarConfig: (u.avatar_config as Record<string, unknown> | null) ?? null,
  };
});

/** Server-only id of the current session row. Never send this to the client. */
export const getCurrentSessionId = cache(async (): Promise<string | null> => {
  const jar = await cookies();
  const raw = jar.get(COOKIE_NAME)?.value;
  if (!raw) return null;
  const row = await queryOne<{ id: string }>(
    `select id from sessions where token_hash = $1 and expires_at > now() limit 1`,
    [hashToken(raw)],
  );
  return row ? String(row.id) : null;
});

export async function requireUser(): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("Not signed in.");
  return user;
}

export class AuthError extends Error {
  code = "unauthorized" as const;
}

export async function withUserTx<T>(
  fn: (client: PoolClient, user: AuthenticatedUser) => Promise<T>,
): Promise<T> {
  const user = await requireUser();
  return withTransaction((client) => fn(client, user));
}
