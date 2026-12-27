import type { DailyTotal, ProgressEntry } from "@/lib/data/types";

/**
 * Dashboard calculations only need per-day totals, not every raw entry.
 * These synthetic rows keep the existing stats/pace/today-target helpers
 * working without shipping notes, ids, or timestamps for every recitation.
 */
export function entriesFromDailyTotals(
  dailyTotals: DailyTotal[],
  userId: string,
): ProgressEntry[] {
  return dailyTotals.map((row) => ({
    id: `${row.trackerId}:${row.entryDate}`,
    userId,
    trackerId: row.trackerId,
    amount: row.amount,
    entryDate: row.entryDate,
    createdAt: `${row.entryDate}T00:00:00.000Z`,
    updatedAt: `${row.entryDate}T00:00:00.000Z`,
  }));
}

export function applyDailyDelta(
  dailyTotals: DailyTotal[],
  trackerId: string,
  entryDate: string,
  delta: number,
): DailyTotal[] {
  const next = dailyTotals.map((row) => ({ ...row }));
  const idx = next.findIndex(
    (row) => row.trackerId === trackerId && row.entryDate === entryDate,
  );
  if (idx >= 0) {
    const amount = next[idx].amount + delta;
    if (amount <= 0) next.splice(idx, 1);
    else next[idx] = { ...next[idx], amount };
    return next;
  }
  if (delta > 0) next.push({ trackerId, entryDate, amount: delta });
  return next;
}
