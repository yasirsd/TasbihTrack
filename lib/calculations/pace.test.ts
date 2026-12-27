import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProgressEntry, Tracker } from "@/lib/data/types";
import {
  computePace,
  currentStreakDays,
  smartQuickAmounts,
  weeklyComparison,
} from "./pace";
import { todayKey, shiftDayKey } from "@/lib/date-utils";

function e(amount: number, entryDate: string, id = Math.random().toString()): ProgressEntry {
  return {
    id,
    userId: "u",
    trackerId: "t1",
    amount,
    entryDate,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const baseTracker: Tracker = {
  id: "t1",
  userId: "u",
  name: "T",
  targetCount: 1000,
  status: "active",
  isPinned: false,
  sortOrder: 0,
  startedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("computePace", () => {
  it("returns no_data when there is no activity and no target date", () => {
    const p = computePace(baseTracker, []);
    expect(p.status).toBe("no_data");
    expect(p.requiredPerDay).toBeNull();
  });

  it("computes required-per-day when target date is set", () => {
    const today = todayKey();
    const future = shiftDayKey(today, 10);
    const tracker: Tracker = { ...baseTracker, targetDate: future, startedAt: today };
    const p = computePace(tracker, [e(200, today)]);
    expect(p.requiredPerDay).toBe(80);
  });

  it("marks completed goals as completed", () => {
    const today = todayKey();
    const p = computePace(baseTracker, [e(1000, today)]);
    expect(p.status).toBe("completed");
  });

  it("returns behind when below expected pace", () => {
    const today = todayKey();
    const started = shiftDayKey(today, -10);
    const future = shiftDayKey(today, 10);
    const tracker: Tracker = {
      ...baseTracker,
      startedAt: started,
      targetDate: future,
      targetCount: 2000,
    };
    // expected ~1000 by now, but total is 100 → behind
    const p = computePace(tracker, [e(100, today)]);
    expect(p.status).toBe("behind");
    expect(p.diffFromTarget).toBeLessThan(0);
  });
});

describe("currentStreakDays", () => {
  it("counts today + yesterday as 2-day streak", () => {
    const today = todayKey();
    const yest = shiftDayKey(today, -1);
    expect(currentStreakDays([e(1, today), e(1, yest)])).toBe(2);
  });
  it("allows starting from yesterday if today has no entry", () => {
    const today = todayKey();
    const yest = shiftDayKey(today, -1);
    const dayBefore = shiftDayKey(today, -2);
    expect(currentStreakDays([e(1, yest), e(1, dayBefore)])).toBe(2);
  });
  it("is 0 when there is no recent activity", () => {
    expect(currentStreakDays([])).toBe(0);
  });
});

describe("weeklyComparison", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Freeze the local clock. weeklyComparison uses todayKey(), which is local. */
  function freezeLocal(year: number, monthIndex: number, day: number, hour = 12) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(year, monthIndex, day, hour, 0, 0, 0));
  }

  it("returns diff when both weeks have entries on a Wednesday", () => {
    // 2026-12-23 is a Wednesday. Week starts Sunday 2026-12-20.
    freezeLocal(2026, 11, 23);
    const w = weeklyComparison([e(200, "2026-12-23"), e(100, "2026-12-16")]);
    expect(w.thisWeek).toBe(200);
    expect(w.lastWeek).toBe(100);
    expect(w.diffPercent).toBe(100);
  });

  it("treats Sunday as the first day of this week, so eight days ago is not last week", () => {
    // 2026-12-27 is a Sunday. Last week is 2026-12-20 .. 2026-12-26.
    // Eight days before Sunday is Saturday 2026-12-19, which belongs to the
    // week before last. The previous relative-date test failed on Sundays
    // because it assumed today-8 always landed in last week.
    freezeLocal(2026, 11, 27);
    const w = weeklyComparison([
      e(200, "2026-12-27"),
      e(100, "2026-12-19"),
      e(50, "2026-12-26"),
    ]);
    expect(w.thisWeek).toBe(200);
    expect(w.lastWeek).toBe(50);
    expect(w.diffPercent).toBe(300);
  });

  it("includes Saturday as the last day of the current week", () => {
    // 2026-12-26 is a Saturday. This week: 2026-12-20 .. 2026-12-26.
    freezeLocal(2026, 11, 26);
    const w = weeklyComparison([
      e(80, "2026-12-26"),
      e(20, "2026-12-20"),
      e(40, "2026-12-19"),
    ]);
    expect(w.thisWeek).toBe(100);
    expect(w.lastWeek).toBe(40);
    expect(w.diffPercent).toBe(150);
  });

  it("counts Sunday with Monday because the week starts on Sunday", () => {
    // 2026-12-28 is a Monday. This week started Sunday 2026-12-27.
    freezeLocal(2026, 11, 28);
    const w = weeklyComparison([
      e(30, "2026-12-28"),
      e(70, "2026-12-27"),
      e(10, "2026-12-26"),
    ]);
    expect(w.thisWeek).toBe(100);
    expect(w.lastWeek).toBe(10);
  });

  it("returns a null percent when last week has no entries", () => {
    freezeLocal(2026, 11, 23);
    const w = weeklyComparison([e(200, "2026-12-23")]);
    expect(w.thisWeek).toBe(200);
    expect(w.lastWeek).toBe(0);
    expect(w.diffPercent).toBeNull();
  });

  it("uses the local calendar day at the IST midnight boundary", () => {
    // 2026-12-26 18:30 UTC == 2026-12-27 00:00 IST. The suite runs in the
    // machine local zone; freeze an instant and assert against todayKey()
    // so the expectation follows the same local-date rule as production.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T18:30:00.000Z"));
    const today = todayKey();
    const yesterday = shiftDayKey(today, -1);
    const w = weeklyComparison([e(15, today), e(9, yesterday)]);
    expect(w.thisWeek + w.lastWeek).toBeGreaterThanOrEqual(15);
    expect([w.thisWeek, w.lastWeek]).toContain(15);
    // Yesterday is either still this week (Mon-Sat) or last week (Sunday).
    if (parseLocalDay(today) === 0) {
      expect(w.thisWeek).toBe(15);
      expect(w.lastWeek).toBe(9);
    } else {
      expect(w.thisWeek).toBe(24);
    }
  });

  it("uses the local calendar day just before the IST midnight boundary", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T18:29:00.000Z"));
    const today = todayKey();
    const w = weeklyComparison([e(11, today)]);
    expect(w.thisWeek).toBe(11);
  });
});

function parseLocalDay(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).getDay();
}

describe("smartQuickAmounts", () => {
  it("returns defaults for empty history", () => {
    expect(smartQuickAmounts([])).toEqual([33, 100, 500, 1000]);
  });
  it("promotes frequently used amounts", () => {
    const today = todayKey();
    const list: ProgressEntry[] = [];
    for (let i = 0; i < 5; i++) list.push(e(500, today, String(i)));
    const out = smartQuickAmounts(list);
    expect(out).toContain(500);
  });
});
