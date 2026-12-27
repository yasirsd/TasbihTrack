"use client";

import { AppShell } from "@/components/app/app-shell";
import { useAuth } from "@/components/auth/auth-context";
import DashboardPage from "../app/dashboard/page";

export default function OfflinePage() {
  const { session, loading } = useAuth();
  if (!loading && !session) {
    return <main className="grid min-h-dvh place-items-center">Connect to sign in.</main>;
  }
  return <AppShell><DashboardPage /></AppShell>;
}
