export const RECOVERY_CODE_LENGTH = 8;
export const RECOVERY_CODE_TTL_MS = 15 * 60 * 1000;
export const RECOVERY_CODE_MAX_FAILURES = 5;
export const REQUEST_LIMIT_PER_USERNAME = 3;
export const REQUEST_LIMIT_PER_IP = 15;
export const REQUEST_WINDOW_MS = 60 * 60 * 1000;
export const REDEEM_LIMIT_PER_IP = 10;
export const REDEEM_WINDOW_MS = 60 * 60 * 1000;
export const OWNER_REAUTH_LIMIT = 5;
export const OWNER_REAUTH_WINDOW_MS = 15 * 60 * 1000;
export const EMERGENCY_CODE_COUNT = 8;
export const MFA_REPLACEMENT_TTL_MS = 15 * 60 * 1000;
export const GENERIC_REQUEST_MESSAGE =
  "If an eligible account exists, your recovery request has been submitted. Contact the app owner privately to receive your recovery code.";
export const GENERIC_REDEEM_ERROR =
  "Recovery failed. Check the details or contact the owner.";
export const GENERIC_RATE_LIMIT_ERROR =
  "Too many attempts. Please wait and try again.";
