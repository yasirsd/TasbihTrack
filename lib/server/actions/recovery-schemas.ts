import { z } from "zod";
import { newPasswordSchema, passwordSchema, usernameSchema, uuidSchema } from "@/lib/validation";

export const recoveryRequestSchema = z.object({
  username: usernameSchema,
});

export const recoveryRedeemSchema = z
  .object({
    username: usernameSchema,
    code: z
      .string()
      .transform((value) => value.replace(/\s+/g, ""))
      .pipe(z.string().regex(/^\d{8}$/, "Enter the 8-digit recovery code.")),
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export const ownerIssueSchema = z.object({
  requestId: uuidSchema,
  password: passwordSchema,
  secondFactor: z.string().trim().min(6).max(32),
  identityConfirmed: z.literal(true),
});

export const ownerRequestIdSchema = z.object({
  requestId: uuidSchema,
});

export const ownerPasswordSchema = z.object({
  password: passwordSchema,
});

export const ownerMfaConfirmSchema = z.object({
  password: passwordSchema,
  totp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit authenticator code."),
});

export const ownerMfaReplaceBeginSchema = z.object({
  password: passwordSchema,
  emergencyCode: z.string().trim().max(32).optional(),
});
