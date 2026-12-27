export function loadSupabaseCa(): string;
export function sanitizeConnectionString(url: string): string;
export function buildPgConfig(url: string): {
  connectionString: string;
  ssl: { ca: string };
};
export declare const LOCAL_DEV_DATABASE: string;
export function inspectDatabaseUrl(url: string): {
  hostname: string;
  database: string;
};
export function isLocalIsolatedDatabaseUrl(url: string): boolean;
export function isRemoteProductionLikeUrl(url: string): boolean;
export function buildAppPgConfig(
  url: string,
  env?: NodeJS.ProcessEnv,
): {
  connectionString: string;
  ssl: false | { ca: string };
};
