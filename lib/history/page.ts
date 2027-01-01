import type { ProgressEntry } from "@/lib/data/types";

export const HISTORY_PAGE_SIZE = 50;
export const HISTORY_PAGE_MAX = 80;

export interface HistoryCursor {
  entryDate: string;
  createdAt: string;
  id: string;
}

export interface HistoryDayTotal {
  date: string;
  total: number;
  count: number;
}

export interface HistoryPageInput {
  trackerId?: string;
  fromDate?: string;
  toDate?: string;
  cursor?: HistoryCursor | null;
  limit?: number;
}

export interface HistoryPageResult {
  entries: ProgressEntry[];
  nextCursor: HistoryCursor | null;
  dayTotals: HistoryDayTotal[];
}

export interface HistorySummary {
  allTime: number;
  today: number;
  rangeTotal: number;
  trackerTotals: { trackerId: string; total: number }[];
  confirmedPendingIds?: string[];
}

export function clampHistoryLimit(limit?: number): number {
  if (!Number.isFinite(limit) || !limit) return HISTORY_PAGE_SIZE;
  return Math.min(HISTORY_PAGE_MAX, Math.max(1, Math.floor(limit)));
}

export function historyTimestamp(value: string): string {
  const match = value.match(
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/,
  );
  if (!match) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : historyTimestamp(parsed.toISOString());
  }
  const fraction = (match[3] ?? "").padEnd(6, "0").slice(0, 6);
  const zone = match[4] ?? "Z";
  if (zone === "Z") return `${match[1]}T${match[2]}.${fraction}Z`;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? `${match[1]}T${match[2]}.${fraction}Z`
    : historyTimestamp(
        `${parsed.toISOString().slice(0, 19)}.${fraction}Z`,
      );
}

export function compareHistoryEntries(a: ProgressEntry, b: ProgressEntry): number {
  if (a.entryDate !== b.entryDate) return a.entryDate < b.entryDate ? 1 : -1;
  const createdA = historyTimestamp(a.createdAt);
  const createdB = historyTimestamp(b.createdAt);
  if (createdA !== createdB) return createdA < createdB ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export function cursorFromEntry(entry: ProgressEntry): HistoryCursor {
  return {
    entryDate: entry.entryDate,
    createdAt: historyTimestamp(entry.createdAt),
    id: entry.id,
  };
}

export function mergeHistoryEntries(
  current: ProgressEntry[],
  incoming: ProgressEntry[],
): ProgressEntry[] {
  const map = new Map<string, ProgressEntry>();
  for (const entry of current) map.set(entry.id, entry);
  for (const entry of incoming) map.set(entry.id, entry);
  return [...map.values()].sort(compareHistoryEntries);
}

export function applyPendingDayTotals(
  dayTotals: HistoryDayTotal[],
  pending: ProgressEntry[],
  confirmedIds: Set<string>,
): HistoryDayTotal[] {
  const map = new Map(dayTotals.map((row) => [row.date, { ...row }]));
  for (const entry of pending) {
    if (confirmedIds.has(entry.id)) continue;
    const current = map.get(entry.entryDate) ?? { date: entry.entryDate, total: 0, count: 0 };
    current.total += entry.amount;
    current.count += 1;
    map.set(entry.entryDate, current);
  }
  return [...map.values()];
}

export function applyPendingSummary(
  summary: { allTime: number; today: number },
  pending: ProgressEntry[],
  confirmedIds: Set<string>,
  today: string,
): { allTime: number; today: number; pendingCount: number } {
  let allTime = summary.allTime;
  let todayTotal = summary.today;
  let pendingCount = 0;
  for (const entry of pending) {
    if (confirmedIds.has(entry.id)) continue;
    allTime += entry.amount;
    if (entry.entryDate === today) todayTotal += entry.amount;
    pendingCount += 1;
  }
  return { allTime, today: todayTotal, pendingCount };
}

export const HISTORY_PAGE_SQL = `
select id, user_id, tracker_id, amount, entry_date, note,
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at
  from progress_entries
 where user_id = $1
   and deleted_at is null
   and ($2::uuid is null or tracker_id = $2)
   and ($3::date is null or entry_date >= $3)
   and ($4::date is null or entry_date <= $4)
   and (
     $5::date is null
     or (entry_date, created_at, id) < ($5::date, $6::timestamptz, $7::uuid)
   )
 order by entry_date desc, created_at desc, id desc
 limit $8
`;

export const HISTORY_DAY_TOTALS_SQL = `
select entry_date, sum(amount)::bigint as total, count(*)::int as count
  from progress_entries
 where user_id = $1
   and deleted_at is null
   and ($2::uuid is null or tracker_id = $2)
   and ($3::date is null or entry_date >= $3)
   and ($4::date is null or entry_date <= $4)
   and entry_date = any($5::date[])
 group by entry_date
`;

export const HISTORY_SUMMARY_SQL = `
select
  coalesce(sum(amount), 0)::bigint as all_time,
  coalesce(sum(amount) filter (where entry_date = $3::date), 0)::bigint as today,
  coalesce(sum(amount) filter (
    where ($4::date is null or entry_date >= $4)
      and ($5::date is null or entry_date <= $5)
  ), 0)::bigint as range_total
from progress_entries
where user_id = $1
  and deleted_at is null
  and ($2::uuid is null or tracker_id = $2)
`;

export const HISTORY_TRACKER_TOTALS_SQL = `
select tracker_id, coalesce(sum(amount), 0)::bigint as total
  from progress_entries
 where user_id = $1
   and deleted_at is null
   and ($2::date is null or entry_date >= $2)
   and ($3::date is null or entry_date <= $3)
 group by tracker_id
`;
