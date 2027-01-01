"use client";

import * as React from "react";
import { cloudRepositories } from "@/lib/data/cloud/cloud-repositories";
import { listQueue, readHistoryCache, writeHistoryCache } from "@/lib/cache/local-cache";
import type { ProgressEntry } from "@/lib/data/types";
import {
  applyPendingDayTotals,
  applyPendingSummary,
  historyTimestamp,
  mergeHistoryEntries,
  type HistoryCursor,
  type HistoryDayTotal,
} from "@/lib/history/page";
import { todayKey } from "@/lib/date-utils";

export function useHistoryPages(options: {
  userId?: string;
  trackerId?: string;
  enabled?: boolean;
}) {
  const { userId, trackerId, enabled = true } = options;
  const [entries, setEntries] = React.useState<ProgressEntry[]>([]);
  const [dayTotals, setDayTotals] = React.useState<HistoryDayTotal[]>([]);
  const [cursor, setCursor] = React.useState<HistoryCursor | null>(null);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fromCache, setFromCache] = React.useState(false);
  const [summary, setSummary] = React.useState<{ allTime: number; today: number; pendingCount: number } | null>(null);
  const generation = React.useRef(0);
  const inFlight = React.useRef(false);
  const cursorRef = React.useRef<HistoryCursor | null>(null);
  const serverEntriesRef = React.useRef<ProgressEntry[]>([]);
  const serverDayTotalsRef = React.useRef<HistoryDayTotal[]>([]);
  const summaryRef = React.useRef<{ allTime: number; today: number } | null>(null);
  cursorRef.current = cursor;

  const pendingRows = React.useCallback(async () => {
    if (!userId) return [] as ProgressEntry[];
    const pending = await listQueue(userId).catch(() => []);
    return pending
      .filter((item) => !trackerId || item.trackerId === trackerId)
      .map((item) => ({
        id: item.id,
        userId,
        trackerId: item.trackerId,
        amount: item.amount,
        entryDate: item.entryDate,
        note: item.note,
        createdAt: historyTimestamp(item.createdAt),
        updatedAt: historyTimestamp(item.createdAt),
      }));
  }, [trackerId, userId]);

  const overlayPending = React.useCallback(
    async (
      rows: ProgressEntry[],
      totals: HistoryDayTotal[],
      confirmedSummary: { allTime: number; today: number } | null,
      extraConfirmed: string[] = [],
    ) => {
      const pending = await pendingRows();
      const confirmed = new Set([...rows.map((row) => row.id), ...extraConfirmed]);
      const extras = pending.filter((item) => !confirmed.has(item.id));
      return {
        entries: mergeHistoryEntries(rows, extras),
        dayTotals: applyPendingDayTotals(totals, pending, confirmed),
        summary: confirmedSummary
          ? applyPendingSummary(confirmedSummary, pending, confirmed, todayKey())
          : null,
        pending,
      };
    },
    [pendingRows],
  );

  const persist = React.useCallback(
    async (
      nextEntries: ProgressEntry[],
      nextTotals: HistoryDayTotal[],
      nextCursor: HistoryCursor | null,
      nextSummary: { allTime: number; today: number } | null,
    ) => {
      if (!userId) return;
      const pendingIds = new Set((await pendingRows()).map((row) => row.id));
      await writeHistoryCache({
        userId,
        trackerId: trackerId ?? null,
        entries: nextEntries.filter((row) => !pendingIds.has(row.id)).slice(0, 100),
        dayTotals: nextTotals,
        summary: nextSummary,
        nextCursor,
        cachedAt: new Date().toISOString(),
      }).catch(() => undefined);
    },
    [pendingRows, trackerId, userId],
  );

  const load = React.useCallback(
    async (mode: "reset" | "more") => {
      if (!userId || !enabled) return;
      if (inFlight.current && mode === "more") return;
      const version = ++generation.current;
      inFlight.current = true;
      if (mode === "reset") {
        if (serverEntriesRef.current.length === 0) setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }
      try {
        const online = typeof navigator === "undefined" ? true : navigator.onLine;
        if (!online) {
          if (mode === "reset") {
            const cached = await readHistoryCache(userId, trackerId ?? null);
            const overlaid = await overlayPending(
              cached?.entries ?? [],
              cached?.dayTotals ?? [],
              cached?.summary ?? null,
            );
            if (version !== generation.current) return;
            setEntries(overlaid.entries);
            setDayTotals(overlaid.dayTotals);
            setCursor(cached?.nextCursor ?? null);
            setHasMore(false);
            summaryRef.current = cached?.summary ?? null;
            setSummary(overlaid.summary);
            setFromCache(Boolean(cached));
            setError(overlaid.entries.length || cached ? null : "offline");
          }
          return;
        }
        const page = await cloudRepositories.listHistoryPage({
          trackerId,
          cursor: mode === "more" ? cursorRef.current : null,
        });
        if (version !== generation.current) return;
        if (page.entries.some((row) => row.userId !== userId)) {
          setError("account");
          return;
        }
        const mergedRows =
          mode === "more"
            ? mergeHistoryEntries(serverEntriesRef.current, page.entries)
            : page.entries;
        const mergedTotals = (() => {
          const map = new Map(
            (mode === "more" ? serverDayTotalsRef.current : []).map((row) => [row.date, row]),
          );
          for (const row of page.dayTotals) map.set(row.date, row);
          return [...map.values()];
        })();
        let nextSummary = summaryRef.current;
        let confirmedPendingIds: string[] = [];
        if (mode === "reset") {
          const pending = await pendingRows();
          const totals = await cloudRepositories.historySummary({
            trackerId,
            today: todayKey(),
            pendingIds: pending.map((row) => row.id),
          });
          if (version !== generation.current) return;
          nextSummary = { allTime: totals.allTime, today: totals.today };
          confirmedPendingIds = totals.confirmedPendingIds ?? [];
        }
        const overlaid = await overlayPending(mergedRows, mergedTotals, nextSummary, confirmedPendingIds);
        if (version !== generation.current) return;
        serverEntriesRef.current = mergedRows;
        serverDayTotalsRef.current = mergedTotals;
        summaryRef.current = nextSummary;
        setEntries(overlaid.entries);
        setDayTotals(overlaid.dayTotals);
        setCursor(page.nextCursor);
        setHasMore(Boolean(page.nextCursor));
        setFromCache(false);
        setSummary(overlaid.summary);
        setError(null);
        await persist(mergedRows, mergedTotals, page.nextCursor, nextSummary);
      } catch (err) {
        if (version !== generation.current) return;
        const cached = mode === "reset" ? await readHistoryCache(userId, trackerId ?? null) : null;
        if (cached) {
          const overlaid = await overlayPending(cached.entries, cached.dayTotals, cached.summary);
          if (version !== generation.current) return;
          setEntries(overlaid.entries);
          setDayTotals(overlaid.dayTotals);
          setCursor(cached.nextCursor);
          setHasMore(false);
          summaryRef.current = cached.summary;
          setSummary(overlaid.summary);
          setFromCache(true);
          setError(null);
          return;
        }
        const message = (err as Error)?.message ?? "";
        if (/Tracker not found/i.test(message)) {
          setError("retry");
          return;
        }
        setError("retry");
      } finally {
        if (version === generation.current) {
          inFlight.current = false;
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [enabled, overlayPending, pendingRows, persist, trackerId, userId],
  );

  React.useEffect(() => {
    serverEntriesRef.current = [];
    serverDayTotalsRef.current = [];
    setEntries([]);
    setDayTotals([]);
    setSummary(null);
    setFromCache(false);
    setLoading(true);
    void load("reset");
    // Reload when the account or tracker filter changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, trackerId, enabled]);

  return {
    entries,
    dayTotals,
    summary,
    loading,
    loadingMore,
    error,
    hasMore,
    fromCache,
    reload: () => load("reset"),
    loadMore: () => load("more"),
  };
}
