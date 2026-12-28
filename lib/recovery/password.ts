import bcrypt from "bcryptjs";

const COST = 12;

export async function hashRecoveryPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

export async function verifyRecoveryPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}
