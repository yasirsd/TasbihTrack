"use server";

import "server-only";
import { getCurrentSessionId, getCurrentUser, requireUser } from "@/lib/server/session";
import { readClientIp } from "@/lib/server/client-ip";
import { getRecoveryDb, readRecoverySecrets } from "@/lib/server/recovery-db";
import { isConfiguredOwner } from "@/lib/recovery/owner";
import {
  beginOwnerMfaEnrollment,
  beginOwnerMfaReplacement,
  cancelOwnerMfaReplacement,
  confirmOwnerMfaEnrollment,
  confirmOwnerMfaReplacement,
  dismissRecoveryRequest,
  issueRecoveryCode,
  loadOwnerDashboard,
  pendingOwnerCount,
  redeemRecoveryCode,
  requestRecovery,
  revokeRecoveryCode,
} from "@/lib/recovery/service";
import { GENERIC_REDEEM_ERROR, GENERIC_REQUEST_MESSAGE } from "@/lib/recovery/constants";
import { sanitizeAvatarConfig } from "@/lib/avatar/config";
import {
  ownerIssueSchema,
  ownerMfaConfirmSchema,
  ownerMfaReplaceBeginSchema,
  ownerPasswordSchema,
  ownerRequestIdSchema,
  recoveryRedeemSchema,
  recoveryRequestSchema,
} from "./recovery-schemas";

export async function requestRecoveryAction(raw: unknown) {
  const parsed = recoveryRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: true, message: GENERIC_REQUEST_MESSAGE };
  }
  try {
    const ip = await readClientIp();
    return await requestRecovery(getRecoveryDb(), {
      username: parsed.data.username,
      ip,
      secrets: readRecoverySecrets(),
    });
  } catch (err) {
    console.error("requestRecoveryAction failed");
    void err;
    return { ok: true, message: GENERIC_REQUEST_MESSAGE };
  }
}

export async function redeemRecoveryAction(raw: unknown) {
  const parsed = recoveryRedeemSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? GENERIC_REDEEM_ERROR,
    };
  }
  try {
    const ip = await readClientIp();
    return await redeemRecoveryCode(getRecoveryDb(), {
      username: parsed.data.username,
      code: parsed.data.code,
      newPassword: parsed.data.password,
      ip,
      secrets: readRecoverySecrets(),
    });
  } catch {
    console.error("redeemRecoveryAction failed");
    return { ok: false, message: GENERIC_REDEEM_ERROR };
  }
}

export async function ownerStatusAction() {
  const user = await getCurrentUser();
  if (!user || !isConfiguredOwner(user.id)) {
    return { isOwner: false, pendingCount: 0, mfaEnrolled: false };
  }
  try {
    const pendingCount = await pendingOwnerCount(
      getRecoveryDb(),
      user.id,
      readRecoverySecrets(),
    );
    return { isOwner: true, pendingCount, mfaEnrolled: false };
  } catch {
    return { isOwner: true, pendingCount: 0, mfaEnrolled: false };
  }
}

export async function ownerDashboardAction() {
  try {
    const user = await requireUser();
    if (!isConfiguredOwner(user.id)) {
      return { ok: false as const, message: "Not authorized." };
    }
    const dashboard = await loadOwnerDashboard(
      getRecoveryDb(),
      user.id,
      readRecoverySecrets(),
      await getCurrentSessionId(),
    );
    if (!dashboard) return { ok: false as const, message: "Not authorized." };
    return {
      ok: true as const,
      dashboard: {
        ...dashboard,
        requests: dashboard.requests.map((row) => ({
          ...row,
          avatarConfig: sanitizeAvatarConfig(row.avatarConfig),
        })),
      },
    };
  } catch {
    return { ok: false as const, message: "Not authorized." };
  }
}

export async function ownerBeginMfaAction(raw: unknown) {
  const parsed = ownerPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false as const, message: "Enter your password to continue." };
  }
  try {
    const user = await requireUser();
    return await beginOwnerMfaEnrollment(getRecoveryDb(), {
      ownerUserId: user.id,
      password: parsed.data.password,
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Not authorized." };
  }
}

export async function ownerConfirmMfaAction(raw: unknown) {
  const parsed = ownerMfaConfirmSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false as const, message: parsed.error.issues[0]?.message ?? "Check the form." };
  }
  try {
    const user = await requireUser();
    return await confirmOwnerMfaEnrollment(getRecoveryDb(), {
      ownerUserId: user.id,
      password: parsed.data.password,
      totp: parsed.data.totp,
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Not authorized." };
  }
}

export async function ownerBeginMfaReplacementAction(raw: unknown) {
  const parsed = ownerMfaReplaceBeginSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false as const, message: "Enter your password and an unused emergency code." };
  }
  try {
    const user = await requireUser();
    return await beginOwnerMfaReplacement(getRecoveryDb(), {
      ownerUserId: user.id,
      sessionId: await getCurrentSessionId(),
      password: parsed.data.password,
      emergencyCode: parsed.data.emergencyCode ?? "",
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Not authorized." };
  }
}

export async function ownerConfirmMfaReplacementAction(raw: unknown) {
  const parsed = ownerMfaConfirmSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false as const, message: parsed.error.issues[0]?.message ?? "Check the form." };
  }
  try {
    const user = await requireUser();
    return await confirmOwnerMfaReplacement(getRecoveryDb(), {
      ownerUserId: user.id,
      sessionId: await getCurrentSessionId(),
      password: parsed.data.password,
      totp: parsed.data.totp,
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Not authorized." };
  }
}

export async function ownerCancelMfaReplacementAction() {
  try {
    const user = await requireUser();
    return await cancelOwnerMfaReplacement(getRecoveryDb(), {
      ownerUserId: user.id,
      sessionId: await getCurrentSessionId(),
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Not authorized." };
  }
}

export async function ownerIssueCodeAction(raw: unknown) {
  const parsed = ownerIssueSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false as const,
      message:
        parsed.error.issues[0]?.message ??
        "Confirm identity, password, and authenticator code.",
    };
  }
  try {
    const user = await requireUser();
    return await issueRecoveryCode(getRecoveryDb(), {
      ownerUserId: user.id,
      requestId: parsed.data.requestId,
      password: parsed.data.password,
      secondFactor: parsed.data.secondFactor,
      identityConfirmed: parsed.data.identityConfirmed,
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Couldn't issue a recovery code." };
  }
}

export async function ownerDismissRequestAction(raw: unknown) {
  const parsed = ownerRequestIdSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, message: "Not authorized." };
  try {
    const user = await requireUser();
    return await dismissRecoveryRequest(getRecoveryDb(), {
      ownerUserId: user.id,
      requestId: parsed.data.requestId,
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Couldn't dismiss that request." };
  }
}

export async function ownerRevokeCodeAction(raw: unknown) {
  const parsed = ownerRequestIdSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, message: "Not authorized." };
  try {
    const user = await requireUser();
    return await revokeRecoveryCode(getRecoveryDb(), {
      ownerUserId: user.id,
      requestId: parsed.data.requestId,
      secrets: readRecoverySecrets(),
    });
  } catch {
    return { ok: false as const, message: "Couldn't revoke that code." };
  }
}
