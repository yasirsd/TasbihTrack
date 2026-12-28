import "server-only";
import { headers } from "next/headers";

export async function readClientIp(): Promise<string> {
  const jar = await headers();
  const vercel = jar.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercel) return vercel.slice(0, 80);
  const real = jar.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 80);
  const forwarded = jar.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.slice(0, 80);
  return "local";
}
