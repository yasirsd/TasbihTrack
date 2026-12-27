import { afterEach, describe, expect, it, vi } from "vitest";
import type { DailyTotal, ProgressEntry, Tracker } from "@/lib/data/types";
import { packDaily, unpackDaily } from "./packed-daily";
import { applyDailyDelta, entriesFromDailyTotals } from "./daily";
import { crossedMilestones } from "./milestones";
import { computePace, currentStreakDays, weeklyComparison } from "./pace";
import {
  bestActivityDay,
  computeTrackerStats,
  mostActiveTracker,
} from "./progress";
import { computeTodayTarget } from "./today-target";
import { buildInsightsSeries } from "./insights-series";

function entry(
  partial: Partial<ProgressEntry> & Pick<ProgressEntry, "id" | "trackerId" | "amount" | "entryDate">,
): ProgressEntry {
  return {
    userId: "u1",
    createdAt: `${partial.entryDate}T08:00:00.000Z`,
    updatedAt: `${partial.entryDate}T08:00:00.000Z`,
    ...partial,
  };
}

function tracker(partial: Partial<Tracker> & Pick<Tracker, "id">): Tracker {
  return {
    userId: "u1",
    name: partial.id,
    targetCount: 1000,
    status: "active",
    isPinned: false,
    sortOrder: 0,
    startedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

function dailyFrom(entries: ProgressEntry[]): DailyTotal[] {
  const map = new Map<string, DailyTotal>();
  for (const row of entries) {
    const key = `${row.trackerId}:${row.entryDate}`;
    const current = map.get(key);
    if (current) current.amount += row.amount;
    else map.set(key, { trackerId: row.trackerId, entryDate: row.entryDate, amount: row.amount });
  }
  return [...map.values()];
}

function snapshot(trackers: Tracker[], entries: ProgressEntry[]) {
  return {
    stats: trackers.map((t) => computeTrackerStats(t, entries)),
    pace: trackers.map((t) => computePace(t, entries)),
    todayTarget: trackers.map((t) => computeTodayTarget(t, entries)),
    streak: currentStreakDays(entries),
    longest: [...new Set(entries.map(e => Date.parse(e.entryDate)))].sort((a,b) => a-b)
      .reduce((s, day) => {
        const run = day - s.day === 86400000 ? s.run + 1 : 1;
        return { day, run, best: Math.max(run, s.best) };
      }, { day: NaN, run: 0, best: 0 }).best,
    weekly: weeklyComparison(entries),
    bestDay: bestActivityDay(entries),
    mostActive: mostActiveTracker(trackers, entries)?.total ?? 0,
    insights7: buildInsightsSeries(entries, "7d"),
    insightsLife: buildInsightsSeries(entries, "lifetime"),
    milestones: trackers.map((t) => {
      const total = computeTrackerStats(t, entries).total;
      return crossedMilestones(0, total, t.targetCount);
    }),
  };
}

function expectParity(trackers: Tracker[], entries: ProgressEntry[]) {
  const daily = dailyFrom(entries);
  const decoded = unpackDaily(JSON.parse(JSON.stringify(packDaily(daily))));
  expect(decoded).toEqual(daily);
  const compact = entriesFromDailyTotals(decoded, "u1");
  expect(snapshot(trackers, compact)).toEqual(snapshot(trackers, entries));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("compact daily totals preserve dashboard calculations", () => {
  it("matches full history for same-day, backdated, edited, and deleted rows", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T10:00:00+05:30"));
    const trackers = [
      tracker({ id: "t1", dailyTarget: 33, targetDate: "2027-01-26" }),
      tracker({ id: "t2", targetCount: 500, status: "paused" }),
    ];
    const entries = [
      entry({ id: "a", trackerId: "t1", amount: 10, entryDate: "2026-12-27" }),
      entry({ id: "b", trackerId: "t1", amount: 15, entryDate: "2026-12-27" }),
      entry({ id: "c", trackerId: "t1", amount: 20, entryDate: "2026-12-20" }),
      entry({ id: "d", trackerId: "t2", amount: 40, entryDate: "2026-12-26" }),
    ];
    expectParity(trackers, entries);

    const edited = entries.map((row) => (row.id === "b" ? { ...row, amount: 25 } : row));
    expectParity(trackers, edited);

    const deleted = edited.filter((row) => row.id !== "c");
    expectParity(trackers, deleted);
  });

  it("matches empty, completed, over-target, and archived trackers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T10:00:00+05:30"));
    const trackers = [
      tracker({ id: "empty", targetCount: 100 }),
      tracker({ id: "done", targetCount: 50, status: "completed" }),
      tracker({ id: "over", targetCount: 30, status: "completed" }),
      tracker({ id: "old", targetCount: 80, status: "archived" }),
    ];
    const entries = [
      entry({ id: "1", trackerId: "done", amount: 50, entryDate: "2026-12-01" }),
      entry({ id: "2", trackerId: "over", amount: 45, entryDate: "2026-12-02" }),
      entry({ id: "3", trackerId: "old", amount: 10, entryDate: "2026-11-30" }),
    ];
    expectParity(trackers, entries);
  });

  it("matches month, year, Sunday-week, IST midnight, and leap-day boundaries", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T00:10:00+05:30"));
    const trackers = [tracker({ id: "t1", targetDate: "2026-03-01", startedAt: "2024-02-28T00:00:00.000Z" })];
    const entries = [
      entry({ id: "sun", trackerId: "t1", amount: 7, entryDate: "2026-12-27" }),
      entry({ id: "sat", trackerId: "t1", amount: 8, entryDate: "2026-12-26" }),
      entry({ id: "month", trackerId: "t1", amount: 9, entryDate: "2026-12-01" }),
      entry({ id: "nov", trackerId: "t1", amount: 11, entryDate: "2026-11-30" }),
      entry({ id: "year", trackerId: "t1", amount: 12, entryDate: "2026-01-01" }),
      entry({ id: "prev", trackerId: "t1", amount: 13, entryDate: "2025-12-31" }),
      entry({ id: "leap", trackerId: "t1", amount: 14, entryDate: "2024-02-29" }),
    ];
    expectParity(trackers, entries);
  });

  it("matches a large synthetic history", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T10:00:00+05:30"));
    const trackers = Array.from({ length: 25 }, (_, i) =>
      tracker({
        id: `t${i}`,
        targetCount: 1000 + i * 10,
        status: i === 24 ? "completed" : i % 11 === 0 && i !== 0 ? "paused" : "active",
        dailyTarget: 33,
        targetDate: "2027-01-26",
      }),
    );
    const entries: ProgressEntry[] = [];
    for (let i = 0; i < 15000; i += 1) {
      const day = String((i % 28) + 1).padStart(2, "0");
      const month = i % 2 === 0 ? "12" : "11";
      entries.push(
        entry({
          id: `e${i}`,
          trackerId: `t${i % 25}`,
          amount: (i % 40) + 1,
          entryDate: `2026-${month}-${day}`,
        }),
      );
    }
    expectParity(trackers, entries);
  });

  it("does not double-count after a mutation and a compact refresh", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T10:00:00+05:30"));
    const trackers = [tracker({ id: "t1", dailyTarget: 33 })];
    const original = [
      entry({ id: "a", trackerId: "t1", amount: 10, entryDate: "2026-12-27" }),
    ];
    const afterAdd = [
      entry({ id: "b", trackerId: "t1", amount: 5, entryDate: "2026-12-27" }),
      ...original,
    ];
    const optimisticDaily = applyDailyDelta(dailyFrom(original), "t1", "2026-12-27", 5);
    const refreshedDaily = dailyFrom(afterAdd);
    expect(optimisticDaily).toEqual(refreshedDaily);
    expectParity(trackers, afterAdd);
    expect(computeTrackerStats(trackers[0], entriesFromDailyTotals(refreshedDaily, "u1")).today).toBe(15);
  });
});
