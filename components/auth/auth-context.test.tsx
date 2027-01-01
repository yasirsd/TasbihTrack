import * as React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "./auth-context";

vi.mock("@/lib/server/actions/auth-actions", () => ({
  currentUserAction: vi.fn(async () => ({ ok: false, code: "unauthorized" })),
  loginAction: vi.fn(),
  logoutAction: vi.fn(),
  registerAction: vi.fn(),
  changePasswordAction: vi.fn(),
  deleteAccountAction: vi.fn(),
  updatePreferencesAction: vi.fn(),
  updateProfileAction: vi.fn(),
}));

vi.mock("@/lib/cache/local-cache", () => ({
  writeCachedSession: vi.fn(() => new Promise(() => undefined)),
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

function Probe() {
  const { session, loading } = useAuth();
  return (
    <div>
      <span>{loading ? "loading" : "ready"}</span>
      <span>{session?.user.username ?? "none"}</span>
    </div>
  );
}

describe("AuthProvider bootstrap", () => {
  it("renders the server user without waiting for IndexedDB", () => {
    render(
      <AuthProvider initialUser={user}>
        <Probe />
      </AuthProvider>,
    );
    expect(screen.getByText("ready")).toBeTruthy();
    expect(screen.getByText("bench_small")).toBeTruthy();
  });

  it("keeps the shell loading until a cached offline session can be restored", () => {
    render(
      <AuthProvider initialUser={null}>
        <Probe />
      </AuthProvider>,
    );
    expect(screen.getByText("loading")).toBeTruthy();
  });
});
