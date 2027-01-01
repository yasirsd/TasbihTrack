import { describe, expect, it } from "vitest";
import type { ProgressEntry } from "@/lib/data/types";
import {
  clampHistoryLimit,
  compareHistoryEntries,
  cursorFromEntry,
  mergeHistoryEntries,
  applyPendingDayTotals,
} from "./page";

function entry(partial: Partial<ProgressEntry> & Pick<ProgressEntry, "id" | "entryDate" | "createdAt">): ProgressEntry {
  return {
    userId: "u1",
    trackerId: "t1",
    amount: 1,
    updatedAt: partial.createdAt,
    ...partial,
  };
}

describe("history page helpers", () => {
  it("orders identical timestamps by id descending", () => {
    const a = entry({ id: "a", entryDate: "2026-12-31", createdAt: "2026-12-31T10:00:00.000Z" });
    const b = entry({ id: "b", entryDate: "2026-12-31", createdAt: "2026-12-31T10:00:00.000Z" });
    expect([a, b].sort(compareHistoryEntries).map((row) => row.id)).toEqual(["b", "a"]);
  });

  it("merges pages without duplicates or reordering skips", () => {
    const first = [
      entry({ id: "c", entryDate: "2026-12-31", createdAt: "2026-12-31T12:00:00.000Z" }),
      entry({ id: "b", entryDate: "2026-12-31", createdAt: "2026-12-31T11:00:00.000Z" }),
    ];
    const second = [
      entry({ id: "b", entryDate: "2026-12-31", createdAt: "2026-12-31T11:00:00.000Z" }),
      entry({ id: "a", entryDate: "2026-12-30", createdAt: "2026-12-30T11:00:00.000Z" }),
    ];
    expect(mergeHistoryEntries(first, second).map((row) => row.id)).toEqual(["c", "b", "a"]);
  });

  it("builds a stable cursor from the last page entry", () => {
    const last = entry({ id: "z", entryDate: "2024-02-29", createdAt: "2024-02-29T18:30:00.000Z" });
    expect(cursorFromEntry(last)).toEqual({
      entryDate: "2024-02-29",
      createdAt: "2024-02-29T18:30:00.000Z",
      id: "z",
    });
  });

  it("bounds page size", () => {
    expect(clampHistoryLimit()).toBe(50);
    expect(clampHistoryLimit(0)).toBe(50);
    expect(clampHistoryLimit(200)).toBe(80);
  });

  it("adds pending amounts to day totals without double-counting confirmed rows", () => {
    const pending = [
      entry({ id: "p1", entryDate: "2026-12-31", createdAt: "2026-12-31T12:00:00.000Z", amount: 5 }),
      entry({ id: "c1", entryDate: "2026-12-31", createdAt: "2026-12-31T11:00:00.000Z", amount: 9 }),
    ];
    const totals = applyPendingDayTotals(
      [{ date: "2026-12-31", total: 20, count: 2 }],
      pending,
      new Set(["c1"]),
    );
    expect(totals).toEqual([{ date: "2026-12-31", total: 25, count: 3 }]);
  });
});
