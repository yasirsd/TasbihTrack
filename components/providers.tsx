"use client";
import type { AuthPublicUser } from "@/lib/server/actions/auth-schemas";
import * as React from "react";
import { ThemeProvider } from "next-themes";
import { ToastProvider } from "@/components/ui/toast";
import { AuthProvider } from "@/components/auth/auth-context";
import { ServiceWorker } from "@/components/pwa/service-worker";
import { AppearanceProvider } from "@/components/appearance/appearance-provider";
import type { Appearance } from "@/lib/appearance/types";
import { KeyboardScope } from "@/components/keyboard-scope";

export function AppProviders({
  initialUser,
  appearance,
  children,
}: {
  initialUser?: AuthPublicUser | null;
  appearance: Appearance;
  children: React.ReactNode;
}) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme={appearance.colorMode}
      enableSystem
      disableTransitionOnChange
    >
      <ToastProvider>
        <AuthProvider initialUser={initialUser}>
          <AppearanceProvider initial={appearance}>
            <KeyboardScope />
            {children}
          </AppearanceProvider>
        </AuthProvider>
        <ServiceWorker />
      </ToastProvider>
    </ThemeProvider>
  );
}
