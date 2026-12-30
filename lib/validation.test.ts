import { describe, expect, it } from "vitest";
import { registrationSchema } from "@/lib/server/actions/auth-schemas";
import { recoveryRedeemSchema, ownerPasswordSchema } from "@/lib/server/actions/recovery-schemas";
import {
  createTrackerSchema,
  newPasswordSchema,
  passwordSchema,
  positiveIntSchema,
  uuidSchema,
  utf8ByteLength,
} from "./validation";

describe("password policy", () => {
  it("keeps the 6-character minimum and allows numeric, alphabetic, and spaced passwords", () => {
    for (const value of ["123456", "abcdef", "pass word", "!!!!!!"]) {
      expect(newPasswordSchema.safeParse(value).success).toBe(true);
      expect(passwordSchema.safeParse(value).success).toBe(true);
    }
    expect(newPasswordSchema.safeParse("12345").success).toBe(false);
    expect(newPasswordSchema.safeParse("12345").error?.issues[0]?.message).toBe(
      "Password needs at least 6 characters.",
    );
  });

  it("rejects newly chosen passwords longer than 72 UTF-8 bytes", () => {
    const ascii72 = "a".repeat(72);
    const ascii73 = "a".repeat(73);
    expect(utf8ByteLength(ascii72)).toBe(72);
    expect(newPasswordSchema.safeParse(ascii72).success).toBe(true);
    expect(newPasswordSchema.safeParse(ascii73).success).toBe(false);
    expect(newPasswordSchema.safeParse(ascii73).error?.issues[0]?.message).toBe(
      "Password is too long.",
    );

    const emoji = "😀".repeat(19);
    expect(utf8ByteLength(emoji)).toBeGreaterThan(72);
    expect(newPasswordSchema.safeParse(emoji).success).toBe(false);
  });

  it("keeps sign-in and current-password checks compatible with longer existing passwords", () => {
    const existing = "a".repeat(73);
    expect(passwordSchema.safeParse(existing).success).toBe(true);
    expect(passwordSchema.safeParse("a".repeat(256)).success).toBe(true);
    expect(passwordSchema.safeParse("a".repeat(257)).success).toBe(false);
    expect(ownerPasswordSchema.safeParse({ password: existing }).success).toBe(true);
  });

  it("applies the new-password rule to registration and recovery reset", () => {
    const tooLong = "a".repeat(73);
    expect(
      registrationSchema.safeParse({
        firstName: "Amina",
        lastName: "",
        gender: "female",
        username: "amina_1",
        password: tooLong,
      }).success,
    ).toBe(false);
    expect(
      recoveryRedeemSchema.safeParse({
        username: "amina_1",
        code: "12345678",
        password: tooLong,
        confirmPassword: tooLong,
      }).success,
    ).toBe(false);
    expect(
      registrationSchema.safeParse({
        firstName: "Amina",
        lastName: "",
        gender: "female",
        username: "amina_1",
        password: "123456",
      }).success,
    ).toBe(true);
  });
});

describe("Zod 4 compatibility", () => {
  it("keeps the number type message", () => {
    const parsed = positiveIntSchema.safeParse("12");
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe("Must be a number.");
  });

  it("still accepts 8-4-4-4-12 identifiers used by existing records and fixtures", () => {
    expect(uuidSchema.safeParse("11111111-1111-4111-8111-111111111111").success).toBe(true);
    expect(uuidSchema.safeParse("11111111-1111-1111-1111-111111111111").success).toBe(true);
    expect(uuidSchema.safeParse("not-a-uuid").success).toBe(false);
    expect(uuidSchema.safeParse("not-a-uuid").error?.issues[0]?.message).toBe("Invalid uuid");
  });

  it("accepts a device calendar date on tracker creation", () => {
    expect(createTrackerSchema.safeParse({
      name: "Phase5C goal",
      targetCount: 100,
      startingProgress: 10,
      entryDate: "2026-12-30",
    }).success).toBe(true);
    expect(createTrackerSchema.safeParse({
      name: "Phase5C goal",
      targetCount: 100,
      entryDate: "30-12-2026",
    }).success).toBe(false);
  });
});
