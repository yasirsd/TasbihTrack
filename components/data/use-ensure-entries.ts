"use client";

import * as React from "react";
import { useData } from "@/components/data/data-context";

/** Load full entry rows only on screens that need history-level detail. */
export function useEnsureEntries(trackerId?: string): boolean {
  const { ensureEntries, entriesReady, readyTracker, loading } = useData();
  React.useEffect(() => {
    if (!loading) void ensureEntries(trackerId).catch(() => undefined);
  }, [ensureEntries, trackerId, loading, entriesReady, readyTracker]);
  return entriesReady || (!!trackerId && readyTracker === trackerId);
}
