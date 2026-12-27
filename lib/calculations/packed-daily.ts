import type { DailyTotal } from "@/lib/data/types";

// Preserve row order and all dates. Flat numeric triples avoid per-row
// property names, repeated UUIDs and a separate Flight record per array.
export interface PackedDaily {
  ids: string[];
  dates: string[];
  values: number[];
}

export function packDaily(rows: DailyTotal[]): PackedDaily {
  const ids = new Map<string, number>();
  const dates = new Map<string, number>();
  const values: number[] = [];
  for (const { trackerId, entryDate, amount } of rows) {
    if (!ids.has(trackerId)) ids.set(trackerId, ids.size);
    if (!dates.has(entryDate)) dates.set(entryDate, dates.size);
    values.push(ids.get(trackerId)!, dates.get(entryDate)!, amount);
  }
  return { ids: [...ids.keys()], dates: [...dates.keys()], values };
}

export function unpackDaily({ ids, dates, values }: PackedDaily): DailyTotal[] {
  const rows: DailyTotal[] = [];
  for (let i = 0; i < values.length; i += 3) {
    rows.push({ trackerId: ids[values[i]], entryDate: dates[values[i + 1]], amount: values[i + 2] });
  }
  return rows;
}
