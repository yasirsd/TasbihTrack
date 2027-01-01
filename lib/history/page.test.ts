import { describe, expect, it } from "vitest";
import type { ProgressEntry } from "@/lib/data/types";
import {
  clampHistoryLimit,
  compareHistoryEntries,
  cursorFromEntry,
  mergeHistoryEntries,
  applyPendingDayTotals,
  applyPendingSummary,
  historyTimestamp,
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
  it("keeps microsecond cursor timestamps instead of truncating to milliseconds", () => {
    expect(historyTimestamp("2026-12-27T07:23:40.529Z")).toBe("2026-12-27T07:23:40.529000Z");
    expect(historyTimestamp("2026-12-27T07:23:40.529061Z")).toBe("2026-12-27T07:23:40.529061Z");
    const earlier = entry({ id: "a", entryDate: "2026-12-27", createdAt: "2026-12-27T07:23:40.529061Z" });
    const later = entry({ id: "b", entryDate: "2026-12-27", createdAt: "2026-12-27T07:23:40.529800Z" });
    expect([earlier, later].sort(compareHistoryEntries).map((row) => row.id)).toEqual(["b", "a"]);
  });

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
      createdAt: "2024-02-29T18:30:00.000000Z",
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

  it("adds unconfirmed pending amounts to History summary totals exactly once", () => {
    const pending = [
      entry({ id: "p1", entryDate: "2026-12-31", createdAt: "2026-12-31T12:00:00.000Z", amount: 9 }),
      entry({ id: "c1", entryDate: "2026-12-31", createdAt: "2026-12-31T11:00:00.000Z", amount: 21 }),
    ];
    expect(
      applyPendingSummary({ allTime: 21, today: 21 }, pending, new Set(["c1"]), "2026-12-31"),
    ).toEqual({ allTime: 30, today: 30, pendingCount: 1 });
  });
});
