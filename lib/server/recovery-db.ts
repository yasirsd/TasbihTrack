import "server-only";
import type { PoolClient } from "pg";
import { query, withTransaction } from "./db";
import type { RecoveryClient, RecoveryDb, RecoverySecrets } from "@/lib/recovery/service";
import { configuredOwnerUserId } from "@/lib/recovery/owner";

function wrapClient(client: PoolClient): RecoveryClient {
  return {
    async query<T = Record<string, unknown>>(text: string, params?: unknown[]) {
      const result = await client.query(text, params as never[]);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  };
}

export function getRecoveryDb(): RecoveryDb {
  return {
    async query<T = Record<string, unknown>>(text: string, params?: unknown[]) {
      const rows = await query<T>(text, params);
      return { rows, rowCount: rows.length };
    },
    async transaction(fn) {
      return withTransaction((client) => fn(wrapClient(client)));
    },
  };
}

export function readRecoverySecrets(): RecoverySecrets {
  return {
    recoverySecret: process.env.TASBIHTRACK_RECOVERY_SECRET ?? "",
    mfaSecret: process.env.TASBIHTRACK_MFA_SECRET ?? "",
    ownerUserId: configuredOwnerUserId(),
  };
}
