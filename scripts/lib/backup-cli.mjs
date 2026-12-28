const PRODUCTION_FLAG = "--owner-production";
const ALLOWED_FLAGS = new Set([
  PRODUCTION_FLAG,
  "--direct",
  "--test",
  "--confirm-passphrase",
]);

function swallowedProductionFlag(env) {
  const value =
    env.npm_config_owner_production ?? env["npm_config_owner-production"];
  return value === "true" || value === "";
}

function looksLikeProductionFlag(arg) {
  const trimmed = String(arg ?? "").replace(/[\\/]+$/g, "");
  return (
    trimmed === PRODUCTION_FLAG ||
    trimmed.startsWith(`${PRODUCTION_FLAG}=`) ||
    String(arg ?? "").includes("owner-production")
  );
}

/**
 * Parse backup CLI arguments. Production mode must be explicit.
 * A malformed or swallowed production flag never falls back to local backup.
 *
 * @param {string[]} [argv]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function parseBackupCli(argv = process.argv, env = process.env) {
  const args = argv.slice(2);
  const unknown = args.filter((arg) => !ALLOWED_FLAGS.has(arg));
  if (unknown.length > 0) {
    const bad = unknown[0];
    if (looksLikeProductionFlag(bad) || swallowedProductionFlag(env)) {
      throw new Error(
        `Production backup flag was not recognized: ${bad}. Refusing to run a local backup.`,
      );
    }
    throw new Error(
      `Unrecognized backup argument: ${bad}. Refusing to guess the backup mode.`,
    );
  }

  const production =
    args.includes(PRODUCTION_FLAG) || swallowedProductionFlag(env);
  if (production && args.includes("--test")) {
    throw new Error("Production backup cannot run in --test mode.");
  }
  if (!production && args.includes("--direct")) {
    throw new Error("--direct is valid only for a production backup.");
  }

  return {
    production,
    test: args.includes("--test"),
    direct: args.includes("--direct"),
    confirmPassphrase:
      production || args.includes("--confirm-passphrase"),
  };
}
