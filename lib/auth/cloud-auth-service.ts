"use client";
import {
  changePasswordAction,
  currentUserAction,
  deleteAccountAction,
  loginAction,
  logoutAction,
  registerAction,
  updatePreferencesAction,
  updateProfileAction,
} from "@/lib/server/actions/auth-actions";
import type { AuthPublicUser } from "@/lib/server/actions/auth-schemas";
import type {
  AuthErrorCode,
  AuthResponse,
  AuthService,
  AuthSession,
  ProfileUpdatePayload,
  RegistrationPayload,
} from "./types";
import type { PublicUser, UserPreferences } from "@/lib/data/types";
import {
  clearCachedSession,
  clearQueueForUser,
  clearSnapshot,
  readCachedSession,
  retainOnlySnapshot,
  writeCachedSession,
} from "@/lib/cache/local-cache";

function toSession(user: AuthPublicUser): AuthSession {
  return {
    user: user as PublicUser,
    expiresAt: user.expiresAt,
    startedAt: new Date().toISOString(),
  };
}

const pendingLogout = "1011:pending-logout";

function logoutPending() {
  try { return localStorage.getItem(pendingLogout) === "1"; } catch { return false; }
}

function markLogout(pending: boolean) {
  try {
    if (pending) localStorage.setItem(pendingLogout, "1");
    else localStorage.removeItem(pendingLogout);
  } catch { /* Storage may be unavailable in private browsing. */ }
}

export class CloudAuthService implements AuthService {
  constructor(private bootstrap?: AuthPublicUser | null) {
    if (bootstrap) this.session = toSession(bootstrap);
  }

  private session: AuthSession | null = null;
  private listeners = new Set<(s: AuthSession | null) => void>();
  /** Incremented whenever sign-in, sign-out, or another session mutation starts. */
  private sessionEpoch = 0;

  private emit() {
    for (const l of this.listeners) l(this.session);
  }

  private beginSessionMutation() {
    this.sessionEpoch += 1;
  }

  private dropInactiveSnapshots() {
    void retainOnlySnapshot(() => this.session?.user.id ?? null).catch(() => undefined);
  }

  onChange(listener: (session: AuthSession | null) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  currentSession(): AuthSession | null {
    return this.session;
  }

  async init(): Promise<AuthSession | null> {
    const epoch = this.sessionEpoch;
    const initial = this.bootstrap;
    this.bootstrap = undefined;
    if (logoutPending()) {
      if (navigator.onLine) await this.signOut();
      return null;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const cached = await readCachedSession<AuthSession>().catch(() => null);
      if (epoch !== this.sessionEpoch) return this.session;
      this.session = cached?.expiresAt && cached.expiresAt > Date.now() ? cached : null;
      this.emit();
      return this.session;
    }
    try {
      const user = initial === undefined ? (await currentUserAction()).user : initial;
      if (epoch !== this.sessionEpoch) return this.session;
      this.session = user ? toSession(user) : null;
      this.emit();
      // Cache writes must not keep the authenticated shell on a loading screen.
      if (this.session) void writeCachedSession(this.session).catch(() => undefined);
      else void clearCachedSession().catch(() => undefined);
      this.dropInactiveSnapshots();
    } catch {
      // A failed online request is never permission to restore a cached identity.
      if (epoch === this.sessionEpoch) {
        this.session = null;
        this.emit();
      }
    }
    return this.session;
  }

  async createAccount(payload: RegistrationPayload): Promise<AuthResponse> {
    this.beginSessionMutation();
    const res = await registerAction(payload, payload.rememberMe ?? true);
    if (!res.ok || !res.user) {
      return { ok: false, code: mapCode(res.code), message: res.error ?? "Couldn't create account." };
    }
    markLogout(false);
    this.session = toSession(res.user);
    await writeCachedSession(this.session).catch(() => undefined);
    this.dropInactiveSnapshots();
    this.emit();
    return { ok: true, session: this.session };
  }

  async signIn(
    username: string,
    password: string,
    rememberMe: boolean = true,
  ): Promise<AuthResponse> {
    this.beginSessionMutation();
    const res = await loginAction(username, password, rememberMe);
    if (!res.ok || !res.user) {
      return { ok: false, code: mapCode(res.code), message: res.error ?? "Sign in failed." };
    }
    markLogout(false);
    this.session = toSession(res.user);
    await writeCachedSession(this.session).catch(() => undefined);
    this.dropInactiveSnapshots();
    this.emit();
    return { ok: true, session: this.session };
  }

  async signOut(): Promise<void> {
    this.beginSessionMutation();
    const userId = this.session?.user.id;
    markLogout(true);
    this.session = null;
    await clearCachedSession().catch(() => undefined);
    if (userId) await clearSnapshot(userId).catch(() => undefined);
    try {
      if (typeof navigator === "undefined" || navigator.onLine) {
        await logoutAction();
        markLogout(false);
      }
    } catch {
      // Keep the local lock until the HttpOnly cookie can be revoked.
    }
    this.emit();
  }

  async changePassword(current: string, next: string): Promise<AuthResponse> {
    const res = await changePasswordAction(current, next);
    if (!res.ok || !res.user) {
      return { ok: false, code: mapCode(res.code), message: res.error ?? "Couldn't change password." };
    }
    this.session = toSession(res.user);
    await writeCachedSession(this.session).catch(() => undefined);
    this.emit();
    return { ok: true, session: this.session };
  }

  async listAccounts() {
    return [];
  }

  async switchAccount(username: string, password: string): Promise<AuthResponse> {
    await this.signOut();
    return this.signIn(username, password);
  }

  async deleteCurrentAccount(password: string): Promise<AuthResponse> {
    this.beginSessionMutation();
    const res = await deleteAccountAction(password);
    if (!res.ok) {
      return { ok: false, code: mapCode(res.code), message: res.error ?? "Couldn't delete account." };
    }
    const removed = this.session;
    // Server has destroyed the user, their sessions, and (via cascade)
    // every tracker/entry/event. Purge the browser-local snapshot and any
    // still-pending offline writes for this user — the DB rows they would
    // target no longer exist. Best-effort; failures never block sign-out.
    if (removed?.user.id) {
      await clearSnapshot(removed.user.id).catch(() => undefined);
      await clearQueueForUser(removed.user.id).catch(() => undefined);
    }
    this.session = null;
    await clearCachedSession().catch(() => undefined);
    this.emit();
    return { ok: true, session: removed ?? ({} as AuthSession) };
  }

  async updatePreferences(prefs: Partial<UserPreferences>): Promise<AuthSession | null> {
    const res = await updatePreferencesAction(prefs);
    if (res.ok && res.user) {
      this.session = toSession(res.user);
      await writeCachedSession(this.session).catch(() => undefined);
      this.emit();
    }
    return this.session;
  }

  async updateProfile(patch: ProfileUpdatePayload): Promise<AuthResponse> {
    const res = await updateProfileAction(patch);
    if (!res.ok || !res.user) {
      return { ok: false, code: mapCode(res.code), message: res.error ?? "Couldn't update profile." };
    }
    this.session = toSession(res.user);
    await writeCachedSession(this.session).catch(() => undefined);
    this.emit();
    return { ok: true, session: this.session };
  }
}

function mapCode(code?: string): AuthErrorCode {
  switch (code) {
    case "invalid_input":
      return "invalid_input";
    case "username_taken":
      return "username_taken";
    case "invalid_credentials":
    case "rate_limited":
      return "invalid_credentials";
    case "unauthorized":
      return "unknown_user";
    default:
      return "internal";
  }
}
