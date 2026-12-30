"use client";
import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { CloudOff, RefreshCw } from "lucide-react";
import { useAuth } from "@/components/auth/auth-context";
import { useData } from "@/components/data/data-context";

export function SyncIndicator() {
  const { session } = useAuth();
  const { sync, pendingCount, queueRevision, failedCount, retryPending } = useData();
  const [unresolvedCount, setUnresolvedCount] = React.useState(0);
  const [archivedBlocked, setArchivedBlocked] = React.useState(0);

  React.useEffect(() => {
    if (!session) {
      setUnresolvedCount(0);
      setArchivedBlocked(0);
      return;
    }
    void import("@/lib/cache/local-cache").then(({ listQueue }) => listQueue(session.user.id)).then((queued) => {
      setUnresolvedCount(queued.filter((item) => item.blocked === "deleted").length);
      setArchivedBlocked(queued.filter((item) => item.blocked === "archived").length);
    }).catch(() => undefined);
  }, [session, pendingCount, queueRevision]);
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    if (sync === "syncing" || sync === "error" || pendingCount > 0) {
      setVisible(true);
      if (sync === "syncing" && pendingCount === 0) {
        const timer = setTimeout(() => setVisible(false), 1500);
        return () => clearTimeout(timer);
      }
      if (sync === "error" && pendingCount === 0) {
        const timer = setTimeout(() => setVisible(false), 3000);
        return () => clearTimeout(timer);
      }
    } else {
      setVisible(false);
    }
  }, [sync, pendingCount]);

  const label =
    unresolvedCount > 0
      ? "Unsynced progress found"
      : archivedBlocked > 0
        ? "Restore the archived goal to sync progress"
      : pendingCount > 0
      ? `${sync === "offline" ? "Offline · " : ""}${pendingCount} pending`
      : sync === "syncing"
        ? "Syncing…"
        : sync === "error"
          ? "Couldn't sync."
          : null;

  return (
    <AnimatePresence>
      {visible && label && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          className="pointer-events-none fixed inset-x-0 top-3 z-40 flex justify-center px-4"
        >
          <div className="flex items-center gap-2 rounded-full border border-border/60 bg-card/95 px-3 py-1.5 text-xs text-muted-foreground shadow-lg backdrop-blur">
            {pendingCount > 0 ? (
              <CloudOff className="h-3.5 w-3.5" />
            ) : (
              <RefreshCw className={`h-3.5 w-3.5 ${sync === "syncing" ? "animate-spin" : ""}`} />
            )}
            {label}
            {failedCount > 0 && sync !== "offline" && (
              <button className="pointer-events-auto min-h-11 underline" onClick={() => void retryPending()}>
                Retry {failedCount} failed
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
