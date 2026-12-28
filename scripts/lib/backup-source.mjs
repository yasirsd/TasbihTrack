export const CORE_APP_TABLES = Object.freeze([
  "users",
  "sessions",
  "login_attempts",
  "trackers",
  "progress_entries",
  "tracker_events",
]);

export const RECOVERY_TABLES = Object.freeze([
  "account_recovery_requests",
  "account_recovery_codes",
  "account_recovery_events",
  "owner_mfa",
  "owner_emergency_codes",
  "recovery_rate_events",
]);

export const APP_TABLES = Object.freeze([...CORE_APP_TABLES, ...RECOVERY_TABLES]);

export function resolveBackupTables(presentNames) {
  const present = [...presentNames];
  const missingCore = CORE_APP_TABLES.filter((name) => !present.includes(name));
  if (missingCore.length > 0) {
    throw new Error(`Backup source is missing required tables: ${missingCore.join(", ")}.`);
  }
  const recoveryPresent = RECOVERY_TABLES.filter((name) => present.includes(name));
  if (recoveryPresent.length === 0) {
    return { tables: [...CORE_APP_TABLES], schema: "pre-0006" };
  }
  const missingRecovery = RECOVERY_TABLES.filter((name) => !present.includes(name));
  if (missingRecovery.length > 0) {
    throw new Error(
      `Backup source is missing required tables: ${missingRecovery.join(", ")}.`,
    );
  }
  return { tables: [...APP_TABLES], schema: "recovery" };
}

/**
 * Refuse unsafe production backup targets before any connection is opened.
 *
 * @param {{ host: string, port: string | number, database: string, mode?: "direct" | "session-pooler" }} target
 */
export function assertOwnerProductionTarget({
  host,
  port,
  database,
  mode = "direct",
}) {
  const hostname = String(host ?? "").trim().toLowerCase();
  const portNumber = Number(port);
  const dbName = String(database ?? "").trim();

  if (!hostname) {
    throw new Error("Production backup requires the direct database host.");
  }
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") {
    throw new Error("Production backup refuses the local development database.");
  }
  if (!Number.isInteger(portNumber) || portNumber <= 0) {
    throw new Error("Production backup requires a numeric database port.");
  }
  if (portNumber === 6543) {
    throw new Error(
      "Production backup refuses transaction-pooler port 6543. Use the direct host or the session pooler on port 5432.",
    );
  }
  if (mode === "session-pooler") {
    if (!hostname.endsWith(".pooler.supabase.com") || portNumber !== 5432) {
      throw new Error(
        "Session-pooler backup requires a *.pooler.supabase.com host on port 5432.",
      );
    }
  } else if (hostname.includes("pooler.supabase") || !/^db\.[a-z0-9]+\.supabase\.co$/.test(hostname)) {
    throw new Error(
      "Production backup requires the direct host db.<project-ref>.supabase.co, unless falling back to the session pooler.",
    );
  }
  if (!dbName) {
    throw new Error("Production backup requires a database name.");
  }
}

/**
 * Collect identity and aggregate counts without returning personal rows.
 *
 * @param {import("pg").Client} client
 */
export async function inspectBackupSource(client) {
  await client.query("set session characteristics as transaction read only");
  const ident = await client.query(`
    select
      current_database() as database,
      current_user as user,
      version() as version
  `);
  const tables = await client.query(
    `
      select table_name
        from information_schema.tables
       where table_schema = 'public'
         and table_name = any($1::text[])
       order by table_name
    `,
    [APP_TABLES],
  );
  const present = tables.rows.map((row) => row.table_name);
  const resolved = resolveBackupTables(present);

  const counts = await client.query(`
    select
      (select count(*)::int from users) as users,
      (select count(*)::int from sessions) as sessions,
      (select count(*)::int from login_attempts) as login_attempts,
      (select count(*)::int from trackers) as trackers,
      (select count(*)::int from progress_entries) as entries,
      (select count(*)::int from tracker_events) as events
  `);
  const recoveryCounts =
    resolved.schema === "recovery"
      ? await client.query(`
          select
            (select count(*)::int from account_recovery_requests) as recovery_requests,
            (select count(*)::int from account_recovery_codes) as recovery_codes
        `)
      : { rows: [{ recovery_requests: 0, recovery_codes: 0 }] };

  return {
    database: ident.rows[0].database,
    user: ident.rows[0].user,
    version: ident.rows[0].version,
    schema: resolved.schema,
    counts: { ...counts.rows[0], ...recoveryCounts.rows[0] },
  };
}

export function formatIdentityReport(label, info) {
  return [
    `${label} database: ${info.database}`,
    `${label} user: ${info.user}`,
    `${label} server: ${info.version}`,
    `${label} aggregate counts: users=${info.counts.users} sessions=${info.counts.sessions} login_attempts=${info.counts.login_attempts} trackers=${info.counts.trackers} entries=${info.counts.entries} events=${info.counts.events} recovery_requests=${info.counts.recovery_requests} recovery_codes=${info.counts.recovery_codes}`,
  ].join("\n");
}

/**
 * Confirm a custom-format dump contains the application tables.
 * This inspects the archive listing only and does not open a database.
 *
 * @param {string} listing
 */
export function inspectCustomDumpListing(listing) {
  const text = String(listing ?? "");
  if (!text.trim()) {
    throw new Error("Dump table of contents is empty.");
  }
  const present = APP_TABLES.filter((table) => {
    const pattern = new RegExp(`\\bTABLE public ${table}\\b`);
    return pattern.test(text);
  });
  try {
    return resolveBackupTables(present);
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? err.message.replace("Backup source", "Dump")
        : "Dump is missing required tables.",
    );
  }
}

/**
 * Structural FAIL results block restore verification. Check 11 leftover
 * rows are a deferred cosmetic data finding and do not mean the archive
 * failed to restore.
 *
 * @param {{ "Check ID": number | string, Status: string, Explanation?: string }} row
 */
export function isBlockingRestoreFailure(row) {
  if (row.Status !== "FAIL") return false;
  if (Number(row["Check ID"]) !== 11) return true;
  return /missing/i.test(String(row.Explanation ?? ""));
}

export function redactSecrets(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("***");
  }
  return out;
}
