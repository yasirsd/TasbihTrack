import { describe, expect, it } from "vitest";
import { applyDailyDelta, entriesFromDailyTotals } from "./daily";
import { computeTrackerStats } from "./progress";
import type { Tracker } from "@/lib/data/types";

const tracker: Tracker = {
  id: "t1",
  userId: "u1",
  name: "Goal",
  targetCount: 100,
  status: "active",
  isPinned: false,
  sortOrder: 0,
  startedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("daily dashboard totals", () => {
  it("preserves tracker totals without raw entry rows", () => {
    const entries = entriesFromDailyTotals(
      [
        { trackerId: "t1", entryDate: "2026-12-26", amount: 40 },
        { trackerId: "t1", entryDate: "2026-12-27", amount: 15 },
      ],
      "u1",
    );
    const stats = computeTrackerStats(tracker, entries);
    expect(stats.total).toBe(55);
  });

  it("applies an optimistic daily delta", () => {
    const next = applyDailyDelta(
      [{ trackerId: "t1", entryDate: "2026-12-27", amount: 10 }],
      "t1",
      "2026-12-27",
      5,
    );
    expect(next).toEqual([{ trackerId: "t1", entryDate: "2026-12-27", amount: 15 }]);
  });
});
