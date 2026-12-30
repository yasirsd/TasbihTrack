import { updateQueueEntry, type PendingWrite } from "@/lib/cache/local-cache";

export function isDeletedWriteError(message: string, code?: string): boolean {
  return code === "tracker_not_found" || message.trim() === "Tracker not found";
}

export function isArchivedWriteError(message: string, code?: string): boolean {
  return code === "archived" || (message.includes("archived") && message.includes("Restore it"));
}

export async function markWriteBlocked(
  item: PendingWrite,
  blocked: "deleted" | "archived",
  trackerName?: string,
): Promise<void> {
  await updateQueueEntry({
    ...item,
    blocked,
    blockedAt: new Date().toISOString(),
    trackerName: item.trackerName ?? trackerName,
  });
}

export async function keepBlockedWriteIfNeeded(
  message: string,
  item: PendingWrite,
  trackerName?: string,
  code?: string,
): Promise<boolean> {
  const deleted = isDeletedWriteError(message, code);
  const archived = isArchivedWriteError(message, code);
  if (!deleted && !archived) return false;
  await markWriteBlocked(item, deleted ? "deleted" : "archived", trackerName);
  return true;
}

export async function blockQueuedWritesForTracker(
  userId: string,
  trackerId: string,
  trackerName?: string,
): Promise<void> {
  const { listQueue } = await import("@/lib/cache/local-cache");
  const queued = await listQueue(userId).catch(() => []);
  for (const item of queued.filter((row) => row.trackerId === trackerId)) {
    await markWriteBlocked(item, "deleted", trackerName);
  }
}
