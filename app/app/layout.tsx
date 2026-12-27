import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { AppShell } from "@/components/app/app-shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) redirect("/");
  return <AppShell>{children}</AppShell>;
}
