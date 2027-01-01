"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/auth-context";
import { DataProvider, useData } from "@/components/data/data-context";
import { BottomNav } from "@/components/navigation/bottom-nav";
import { SideRail } from "@/components/navigation/side-rail";
import { AddProgressSheet } from "@/components/progress/add-progress-sheet";
import { CreateTrackerSheet } from "@/components/trackers/create-tracker-sheet";
import { AddSheetContext, useAddSheet } from "@/components/navigation/add-sheet-context";
import { OfflineIndicator } from "@/components/pwa/offline-indicator";
import { ImportLocalDialog } from "@/components/migration/import-local-dialog";
import { MigrationProvider } from "@/components/migration/migration-context";
import { CompleteProfileDialog } from "@/components/profile/complete-profile-dialog";
import { CelebrationProvider } from "@/components/celebration/celebration-context";
import { MilestoneCelebration } from "@/components/celebration/milestone-celebration";
import { SyncIndicator } from "@/components/pwa/sync-indicator";
import dynamic from "next/dynamic";

const UnsyncedRecovery = dynamic(
  () => import("@/components/progress/unsynced-recovery").then((m) => m.UnsyncedRecovery),
  { ssr: false },
);

function RecoveryGate() {
  const { session } = useAuth();
  const { pendingCount, queueRevision } = useData();
  const [needed, setNeeded] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    if (!session || pendingCount === 0) {
      setNeeded(false);
      return;
    }
    void import("@/lib/cache/local-cache").then(async ({ listQueue }) => {
      const queued = await listQueue(session.user.id).catch(() => []);
      if (!cancelled) setNeeded(queued.some((item) => item.blocked === "deleted"));
    });
    return () => {
      cancelled = true;
    };
  }, [session, pendingCount, queueRevision]);

  if (!needed) return null;
  return <UnsyncedRecovery />;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { session, loading, startupError, refresh } = useAuth();
  const router = useRouter();
  const [addOpen, setAddOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [initialTrackerId, setInitialTrackerId] = React.useState<string | undefined>(undefined);

  React.useEffect(() => {
    if (!loading && !session && !startupError) router.replace("/");
  }, [loading, session, startupError, router]);

  React.useEffect(() => {
    if (typeof window === "undefined" || !session) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("add") === "1") setAddOpen(true);
  }, [session]);

  if (startupError && !session) {
    return (
      <div className="app-shell grid min-h-dvh place-items-center px-6 text-center">
        <div className="space-y-3">
          <p className="text-lg font-medium">Couldn&apos;t open your tracker.</p>
          <p className="text-sm text-muted-foreground">Saved progress is still on this device.</p>
          <button type="button" className="min-h-11 rounded-full border border-border px-4 text-sm" onClick={() => { refresh(); window.location.reload(); }}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (loading || !session) {
    return (
      <div className="app-shell grid min-h-dvh place-items-center">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <div className="h-2 w-2 animate-pulse rounded-full bg-crimson" />
          Preparing your journey…
        </div>
      </div>
    );
  }

  return (
    <DataProvider key={session.user.id}>
     <MigrationProvider>
      <CelebrationProvider>
      <AddSheetContext.Provider
        value={{
          openAdd: (id) => {
            setInitialTrackerId(id);
            setAddOpen(true);
          },
          openCreate: () => setCreateOpen(true),
        }}
      >
        <div className="app-shell">
          <SideRail onAdd={() => setAddOpen(true)} />
          <div className="lg:pl-72">
            <main className="mx-auto w-full max-w-3xl px-5 pb-32 pt-[calc(1.25rem+env(safe-area-inset-top,0px))] lg:px-10 lg:pb-16 lg:pt-8 xl:max-w-4xl">
              <div className="mb-3 flex flex-col items-center gap-2 empty:contents">
                <OfflineIndicator />
                <SyncIndicator />
              </div>
              {children}
            </main>
          </div>
          <BottomNav onAdd={() => setAddOpen(true)} />
          <RecoveryGate />
          <ImportLocalDialog />
          <CompleteProfileDialog />
          <AddProgressSheet
            open={addOpen}
            onOpenChange={setAddOpen}
            initialTrackerId={initialTrackerId}
          />
          <CreateTrackerSheet open={createOpen} onOpenChange={setCreateOpen} />
          <MilestoneCelebration />
        </div>
      </AddSheetContext.Provider>
      </CelebrationProvider>
     </MigrationProvider>
    </DataProvider>
  );
}

export { useAddSheet };
