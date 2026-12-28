"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { ownerStatusAction } from "@/lib/server/actions/recovery-actions";

const OwnerAccountManagement = dynamic(
  () =>
    import("@/components/profile/owner-account-management").then(
      (mod) => mod.OwnerAccountManagement,
    ),
  { ssr: false },
);

export function OwnerAccountGate() {
  const [visible, setVisible] = React.useState(false);
  const [pendingCount, setPendingCount] = React.useState(0);

  const refresh = React.useCallback(async () => {
    const status = await ownerStatusAction();
    setVisible(status.isOwner);
    setPendingCount(status.pendingCount);
  }, []);

  React.useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  if (!visible) return null;

  return (
    <section>
      <h2 className="mb-2 px-4 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
        Account Management
        {pendingCount > 0 ? ` · ${pendingCount}` : ""}
      </h2>
      <div className="space-y-3 rounded-3xl border border-border/60 bg-card p-4 clay-card">
        <OwnerAccountManagement />
      </div>
    </section>
  );
}
