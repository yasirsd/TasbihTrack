import fs from "node:fs";
import path from "node:path";

export const PRODUCTION_BACKUP_CONFIG = path.join(
  process.cwd(),
  ".local",
  "production-backup.json",
);

const SECRET_KEYS = [
  "password",
  "passphrase",
  "passwd",
  "secret",
  "connectionString",
  "url",
  "postgresUrl",
];

function assertNoSecrets(value, trail = "config") {
  if (!value || typeof value !== "object") return;
  for (const [key, nested] of Object.entries(value)) {
    if (SECRET_KEYS.includes(key)) {
      throw new Error(
        `${trail} must not store ${key}. Enter the database password and backup passphrase only at the hidden prompts.`,
      );
    }
    assertNoSecrets(nested, `${trail}.${key}`);
  }
}

function requireText(value, label) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`Production backup config is missing ${label}.`);
  return text;
}

/**
 * Load the gitignored production backup target. Never reads a password.
 *
 * @param {string} [filePath]
 */
export function loadProductionBackupConfig(filePath = PRODUCTION_BACKUP_CONFIG) {
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Missing ${filePath}. Create the gitignored local configuration file before running the production backup.`,
    );
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  assertNoSecrets(parsed);

  const projectRef = requireText(parsed.projectRef, "projectRef");
  const preferredMode = String(parsed.preferredMode ?? "session-pooler").trim();
  if (preferredMode !== "session-pooler" && preferredMode !== "direct") {
    throw new Error("preferredMode must be session-pooler or direct.");
  }

  const direct = {
    host: requireText(parsed.direct?.host, "direct.host").toLowerCase(),
    port: Number(parsed.direct?.port ?? 5432),
    database: requireText(parsed.direct?.database ?? "postgres", "direct.database"),
    user: requireText(parsed.direct?.user ?? "postgres", "direct.user"),
    mode: "direct",
  };
  if (direct.host !== `db.${projectRef}.supabase.co`) {
    throw new Error(
      "Production backup config host does not match db.<projectRef>.supabase.co.",
    );
  }

  const sessionPoolerHost = String(parsed.sessionPooler?.host ?? "")
    .trim()
    .toLowerCase();
  const sessionPooler = sessionPoolerHost
    ? {
        host: sessionPoolerHost,
        port: Number(parsed.sessionPooler?.port ?? 5432),
        database: requireText(
          parsed.sessionPooler?.database ?? "postgres",
          "sessionPooler.database",
        ),
        user: requireText(
          parsed.sessionPooler?.user ?? `postgres.${projectRef}`,
          "sessionPooler.user",
        ),
        mode: "session-pooler",
      }
    : null;

  if (preferredMode === "session-pooler" && !sessionPooler) {
    throw new Error(
      "preferredMode session-pooler requires sessionPooler.host from the Supabase dashboard.",
    );
  }
  if (sessionPooler && sessionPooler.port !== 5432) {
    throw new Error("Session pooler backups must use port 5432, not transaction-pooler port 6543.");
  }
  if (sessionPooler && sessionPooler.user !== `postgres.${projectRef}`) {
    throw new Error("Session-pooler user must be postgres.<projectRef>.");
  }

  return {
    project: requireText(parsed.project ?? "tasbihtrack-db", "project"),
    projectRef,
    preferredMode,
    direct,
    sessionPooler,
  };
}

/**
 * Choose the production backup target. Session pooler is the default when configured.
 *
 * @param {ReturnType<typeof loadProductionBackupConfig>} config
 * @param {{ direct?: boolean }} [options]
 */
export function selectProductionBackupTarget(config, options = {}) {
  if (options.direct || config.preferredMode === "direct") {
    return config.direct;
  }
  if (!config.sessionPooler) {
    throw new Error("Session pooler configuration is missing.");
  }
  return config.sessionPooler;
}

export function isDirectConnectivityError(error) {
  const text = `${error?.code ?? ""} ${error?.message ?? error ?? ""}`;
  return /ENETUNREACH|EHOSTUNREACH|EADDRNOTAVAIL|ENOTFOUND|ETIMEDOUT|timeout|Network is unreachable|No route to host|getaddrinfo/i.test(
    text,
  );
}

export function formatTargetBanner(config, target) {
  const modeLabel =
    target.mode === "session-pooler" ? "Session pooler" : "Direct connection";
  return [
    `Project: ${config.project}`,
    `Mode: ${modeLabel}`,
    `Host: ${target.host}`,
    `Port: ${target.port}`,
    `Database: ${target.database}`,
    `User: ${target.user}`,
    target.mode === "session-pooler"
      ? "Confirm this host matches Supabase Dashboard → Connect → Session pooler before entering the password."
      : "Confirm this host matches Supabase Dashboard → Connect → Direct connection before entering the password.",
  ].join("\n");
}
