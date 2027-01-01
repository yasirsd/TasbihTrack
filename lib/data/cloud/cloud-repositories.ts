"use client";
import { unpackDaily } from "@/lib/calculations/packed-daily";
import {
  createTrackerAction,
  deleteTrackerAction,
  listDashboardAction,
  listEntriesAction,
  listTrackersAction,
  reorderTrackersAction,
  trackerEventsAction,
  updateTrackerAction,
} from "@/lib/server/actions/tracker-actions";
import {
  historySummaryAction,
  listHistoryPageAction,
} from "@/lib/server/actions/history-actions";
import type {
  HistoryPageInput,
  HistoryPageResult,
  HistorySummary,
} from "@/lib/history/page";
import {
  createEntryAction,
  deleteEntryAction,
  updateEntryAction,
} from "@/lib/server/actions/entry-actions";
import type {
  CreateEntryInput,
  CreateEntryResult,
  CreateTrackerInput,
  DailyTotal,
  ProgressEntry,
  RecentTrackerAmounts,
  Tracker,
  UpdateEntryInput,
  UpdateTrackerInput,
} from "@/lib/data/types";
import type { JourneyEvent } from "@/lib/data/journey-types";

export class UnauthorizedError extends Error {
  code = "unauthorized" as const;
}

/**
 * Wrap a server-action call so a missing/expired session surfaces as a
 * typed error the client can act on (redirect to auth).
 */
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const msg = (err as Error)?.message ?? "";
    if (/Not signed in|unauthorized/i.test(msg)) throw new UnauthorizedError(msg);
    throw err;
  }
}

export interface CloudSnapshot {
  trackers: Tracker[];
  entries: ProgressEntry[];
}

export interface DashboardSnapshot {
  trackers: Tracker[];
  dailyTotals: DailyTotal[];
  recentAmounts: RecentTrackerAmounts[];
}

export const cloudRepositories = {
  async list(): Promise<CloudSnapshot> {
    return guarded(() => listTrackersAction());
  },
  async listDashboard(): Promise<DashboardSnapshot> {
    const snapshot = await guarded(() => listDashboardAction());
    return { ...snapshot, dailyTotals: unpackDaily(snapshot.dailyTotals) };
  },
  async listEntries(trackerId?: string): Promise<ProgressEntry[]> {
    return guarded(() => listEntriesAction(trackerId));
  },
  async listHistoryPage(input: HistoryPageInput = {}): Promise<HistoryPageResult> {
    return guarded(() => listHistoryPageAction(input));
  },
  async historySummary(input: {
    trackerId?: string;
    today: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<HistorySummary> {
    return guarded(() => historySummaryAction(input));
  },
  async createTracker(input: CreateTrackerInput): Promise<Tracker> {
    return guarded(() => createTrackerAction(input));
  },
  async updateTracker(id: string, patch: UpdateTrackerInput): Promise<Tracker> {
    return guarded(() => updateTrackerAction({ ...patch, id }));
  },
  async deleteTracker(id: string): Promise<void> {
    return guarded(() => deleteTrackerAction(id));
  },
  async reorderTrackers(ids: string[]): Promise<void> {
    return guarded(() => reorderTrackersAction(ids));
  },
  async createEntry(input: CreateEntryInput): Promise<CreateEntryResult> {
    const result = await guarded(() => createEntryAction(input));
    if (result.rejected) {
      const err = new Error(result.rejected.message) as Error & { code?: string };
      err.code = result.rejected.code;
      throw err;
    }
    return result;
  },
  async updateEntry(id: string, patch: UpdateEntryInput): Promise<ProgressEntry> {
    return guarded(() => updateEntryAction({ ...patch, id }));
  },
  async deleteEntry(id: string): Promise<void> {
    return guarded(() => deleteEntryAction(id));
  },
  async trackerEvents(trackerId: string): Promise<JourneyEvent[]> {
    return guarded(() => trackerEventsAction(trackerId));
  },
};
