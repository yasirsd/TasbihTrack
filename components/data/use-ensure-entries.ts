"use client";

import * as React from "react";
import { useData } from "@/components/data/data-context";

/** Load full entry rows only on screens that need history-level detail. */
export function useEnsureEntries(): boolean {
  const { ensureEntries, entriesReady } = useData();
  React.useEffect(() => {
    void ensureEntries().catch(() => undefined);
  }, [ensureEntries]);
  return entriesReady;
}
