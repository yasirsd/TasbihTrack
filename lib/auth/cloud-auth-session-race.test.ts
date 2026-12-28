import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const currentUserAction = vi.fn();
const loginAction = vi.fn();
const logoutAction = vi.fn();
const registerAction = vi.fn();
const changePasswordAction = vi.fn();
const deleteAccountAction = vi.fn();
const updatePreferencesAction = vi.fn();
const updateProfileAction = vi.fn();

vi.mock("@/lib/server/actions/auth-actions", () => ({
  currentUserAction: (...args: unknown[]) => currentUserAction(...args),
  loginAction: (...args: unknown[]) => loginAction(...args),
  logoutAction: (...args: unknown[]) => logoutAction(...args),
  registerAction: (...args: unknown[]) => registerAction(...args),
  changePasswordAction: (...args: unknown[]) => changePasswordAction(...args),
  deleteAccountAction: (...args: unknown[]) => deleteAccountAction(...args),
  updatePreferencesAction: (...args: unknown[]) => updatePreferencesAction(...args),
  updateProfileAction: (...args: unknown[]) => updateProfileAction(...args),
}));

vi.mock("@/lib/cache/local-cache", () => ({
  writeCachedSession: vi.fn(async () => undefined),
  readCachedSession: vi.fn(async () => null),
  clearCachedSession: vi.fn(async () => undefined),
  clearSnapshot: vi.fn(async () => undefined),
  retainOnlySnapshot: vi.fn(async (_active: () => string | null) => undefined),
  clearQueueForUser: vi.fn(async () => undefined),
}));

const user = {
  id: "user-1",
  username: "bench_small",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  preferences: {},
  profile: { firstName: "Synthetic", lastName: null, gender: null, avatar: null },
};

describe("CloudAuthService session init race", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses server bootstrap once, then asks the server on refresh", async () => {
    const { CloudAuthService } = await import("./cloud-auth-service");
    const service = new CloudAuthService(null);
    expect(await service.init()).toBeNull();
    expect(currentUserAction).not.toHaveBeenCalled();
    currentUserAction.mockResolvedValue({ ok: true, user });
    expect((await service.init())?.user.id).toBe(user.id);
    expect(currentUserAction).toHaveBeenCalledTimes(1);
  });

  it("never trusts cached identity on an online error or after offline expiry", async () => {
    const cache = await import("@/lib/cache/local-cache");
    const { CloudAuthService } = await import("./cloud-auth-service");
    const service = new CloudAuthService();
    vi.stubGlobal("navigator", { onLine: true });
    currentUserAction.mockRejectedValue(new Error("unavailable"));
    expect(await service.init()).toBeNull();
    expect(cache.readCachedSession).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { onLine: false });
    vi.mocked(cache.readCachedSession).mockResolvedValueOnce({ user, expiresAt: Date.now() - 1 });
    expect(await service.init()).toBeNull();
    vi.mocked(cache.readCachedSession).mockResolvedValueOnce({ user, expiresAt: Date.now() + 60000 });
    expect((await service.init())?.user.id).toBe(user.id);
    expect(currentUserAction).toHaveBeenCalledTimes(1);
  });

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubGlobal("navigator", { onLine: true });
    currentUserAction.mockReset();
    loginAction.mockReset();
    logoutAction.mockReset();
  });

  it("does not let a slow unauthenticated init clear a session that just signed in", async () => {
    let resolveInit: (value: unknown) => void = () => undefined;
    currentUserAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveInit = resolve;
        }),
    );
    loginAction.mockResolvedValue({ ok: true, user });

    const { CloudAuthService } = await import("./cloud-auth-service");
    const service = new CloudAuthService();
    const initPromise = service.init();
    const signInResult = await service.signIn("bench_small", "DevOnly-1011-local", true);
    expect(signInResult.ok).toBe(true);
    expect(service.currentSession()?.user.username).toBe("bench_small");

    resolveInit({ ok: false, code: "unauthorized" });
    await initPromise;

    expect(service.currentSession()?.user.username).toBe("bench_small");
  });

  it("drops inactive snapshots on revocation and account switch while keeping queued writes", async () => {
    const cache = await import("@/lib/cache/local-cache");
    const kept: Array<string | null> = [];
    vi.mocked(cache.retainOnlySnapshot).mockImplementation(async (active) => {
      kept.push(active());
    });
    const { CloudAuthService } = await import("./cloud-auth-service");
    const service = new CloudAuthService();
    currentUserAction.mockResolvedValueOnce({ ok: true, user });
    await service.init();
    currentUserAction.mockResolvedValueOnce({ ok: false, code: "unauthorized" });
    await service.init();
    loginAction.mockResolvedValueOnce({ ok: true, user: { ...user, id: "user-2" } });
    await service.signIn("bench_medium", "synthetic", true);
    expect(kept).toEqual(["user-1", null, "user-2"]);
    expect(cache.clearQueueForUser).not.toHaveBeenCalled();
    vi.mocked(cache.retainOnlySnapshot).mockImplementation(async () => undefined);
  });
});
