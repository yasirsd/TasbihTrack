import "server-only";
import fs from "node:fs";
import { Pool, types, type PoolClient } from "pg";
import { env } from "./env";
import { buildAppPgConfig } from "./pg-config.mjs";

function logLocalQuery(text: string) {
  const dest = process.env.TASBIH_LOCAL_QUERY_LOG;
  if (!dest || process.env.TASBIHTRACK_LOCAL_DB !== "1") return;
  try {
    fs.appendFileSync(
      dest,
      `${JSON.stringify({ t: Date.now(), sql: text.replace(/\s+/g, " ").trim() })}\n`,
    );
  } catch {
    /* measurement-only; never fail a request because logging failed */
  }
}

// bigint columns → JS number (safe up to 2^53 = 9,007,199,254,740,992).
// Progress amounts and targets easily fit — we validate against 10^15 at the boundary.
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

declare global {
  // eslint-disable-next-line no-var
  var __tasbih_pg_pool: Pool | undefined;
}

function makePool(): Pool {
  return new Pool({
    ...buildAppPgConfig(env.postgresUrl),
    max: 5,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
  });
}

export function getPool(): Pool {
  if (!globalThis.__tasbih_pg_pool) {
    globalThis.__tasbih_pg_pool = makePool();
  }
  return globalThis.__tasbih_pg_pool;
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
): Promise<T[]> {
  const pool = getPool();
  logLocalQuery(text);
  const res = await pool.query({ text, values: params as never[] });
  return res.rows as T[];
}

export async function queryOne<T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getPool();
  const client = await pool.connect();
  const originalQuery = client.query;
  if (process.env.TASBIHTRACK_LOCAL_DB === "1" && process.env.TASBIH_LOCAL_QUERY_LOG) {
    client.query = ((...args: unknown[]) => {
      const first = args[0];
      const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text;
      if (typeof text === "string") logLocalQuery(text);
      return originalQuery.call(client, ...(args as Parameters<typeof originalQuery>));
    }) as typeof client.query;
  }
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    try {
      await client.query("rollback");
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.query = originalQuery as typeof client.query;
    client.release();
  }
}

export const MAX_SAFE_AMOUNT = 1_000_000_000_000; // 1 trillion, generous cap
