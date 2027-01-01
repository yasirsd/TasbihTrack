"use client";
import type { AuthPublicUser } from "@/lib/server/actions/auth-schemas";
import * as React from "react";
import { CloudAuthService } from "@/lib/auth/cloud-auth-service";
import type { AuthService, AuthSession } from "@/lib/auth/types";

interface AuthContextValue {
  service: AuthService;
  session: AuthSession | null;
  loading: boolean;
  startupError: boolean;
  refresh: () => void;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ initialUser, children }: { initialUser?: AuthPublicUser | null; children: React.ReactNode }) {
  const [service] = React.useState<AuthService>(() => new CloudAuthService(initialUser));
  const [session, setSession] = React.useState<AuthSession | null>(() => service.currentSession());
  const [loading, setLoading] = React.useState(() => !service.currentSession());
  const [startupError, setStartupError] = React.useState(false);
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    let mounted = true;
    const timer = window.setTimeout(() => {
      if (!mounted || service.currentSession()) return;
      setLoading(false);
      setStartupError(true);
    }, 8000);
    service
      .init()
      .then(() => {
        if (!mounted) return;
        setSession(service.currentSession());
        setStartupError(false);
      })
      .catch(() => {
        if (!mounted) return;
        if (!service.currentSession()) setStartupError(true);
      })
      .finally(() => {
        if (mounted) setLoading(false);
        window.clearTimeout(timer);
      });
    const onOnline = () => {
      if (!service.currentSession()) void service.init();
    };
    window.addEventListener("online", onOnline);
    const unsub = service.onChange((s) => setSession(s));
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      unsub();
    };
  }, [service, nonce]);

  const refresh = React.useCallback(() => setNonce((n) => n + 1), []);

  return (
    <AuthContext.Provider value={{ service, session, loading, startupError, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
