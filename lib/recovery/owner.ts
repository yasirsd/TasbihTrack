const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function configuredOwnerUserId(
  raw: string | undefined = process.env.TASBIHTRACK_APP_OWNER_USER_ID,
): string | null {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!UUID_RE.test(value)) return null;
  return value;
}

export function isConfiguredOwner(
  userId: string | null | undefined,
  rawOwnerId?: string,
): boolean {
  const ownerId = configuredOwnerUserId(rawOwnerId);
  if (!ownerId || !userId) return false;
  return ownerId === String(userId).trim().toLowerCase();
}

export function recoverySecretsConfigured(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(
    env.TASBIHTRACK_RECOVERY_SECRET &&
      env.TASBIHTRACK_RECOVERY_SECRET.length >= 32 &&
      env.TASBIHTRACK_MFA_SECRET &&
      env.TASBIHTRACK_MFA_SECRET.length >= 32,
  );
}
