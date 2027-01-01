import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const currentUserAction = vi.fn();
const writeCachedSession = vi.fn(async (_session: unknown) => undefined);

vi.mock("@/lib/server/actions/auth-actions", () => ({
  currentUserAction: (...args: unknown[]) => currentUserAction(...args),
  loginAction: vi.fn(),
  logoutAction: vi.fn(),
  registerAction: vi.fn(),
  changePasswordAction: vi.fn(),
  deleteAccountAction: vi.fn(),
  updatePreferencesAction: vi.fn(),
  updateProfileAction: vi.fn(),
}));

vi.mock("@/lib/cache/local-cache", () => ({
  writeCachedSession: (session: unknown) => writeCachedSession(session),
  readCachedSession: vi.fn(async () => null),
  clearCachedSession: vi.fn(async () => undefined),
  clearSnapshot: vi.fn(async () => undefined),
  retainOnlySnapshot: vi.fn(async () => undefined),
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

describe("CloudAuthService startup", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubGlobal("navigator", { onLine: true });
    writeCachedSession.mockImplementation(() => new Promise<undefined>(() => undefined));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("exposes the server bootstrap session before cache persistence finishes", async () => {
    const { CloudAuthService } = await import("./cloud-auth-service");
    const service = new CloudAuthService(user);
    expect(service.currentSession()?.user.id).toBe(user.id);
    await expect(service.init()).resolves.toMatchObject({ user: { id: user.id } });
    expect(currentUserAction).not.toHaveBeenCalled();
  });
});
