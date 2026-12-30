import { cloudRepositories, UnauthorizedError } from "@/lib/data/cloud/cloud-repositories";
import {
  dequeueWrite,
  listQueue,
  updateQueueEntry,
  type PendingWrite,
} from "@/lib/cache/local-cache";
import {
  isArchivedWriteError,
  isDeletedWriteError,
  markWriteBlocked,
} from "@/lib/cache/pending-blocks";
import type { Tracker } from "@/lib/data/types";

const MAX_QUEUE_ATTEMPTS = 5;

export async function flushPendingWrites(options: {
  userId: string;
  manual: boolean;
  currentUserId: () => string | undefined;
  trackers: Tracker[];
  signOut: () => Promise<void>;
}): Promise<{ saved: boolean; signedOut: boolean }> {
  const pending = await listQueue(options.userId);
  let saved = false;
  for (const item of pending) {
    if (options.currentUserId() !== options.userId) return { saved, signedOut: false };
    const tracker = options.trackers.find((row) => row.id === item.trackerId);
    if (item.blocked === "deleted") continue;
    if (item.blocked === "archived") {
      if (!tracker || tracker.status === "archived") continue;
      await updateQueueEntry({ ...item, blocked: undefined, blockedAt: undefined });
    } else if (!options.manual && item.attempts >= MAX_QUEUE_ATTEMPTS) {
      continue;
    }
    try {
      await cloudRepositories.createEntry({
        clientId: item.id,
        trackerId: item.trackerId,
        amount: item.amount,
        entryDate: item.entryDate,
        note: item.note,
      });
      await dequeueWrite(item.id);
      saved = true;
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        await options.signOut().catch(() => undefined);
        return { saved, signedOut: true };
      }
      const message = (err as Error)?.message ?? "";
      const code = (err as Error & { code?: string }).code;
      if (isDeletedWriteError(message, code)) {
        await markWriteBlocked(item, "deleted", tracker?.name);
        continue;
      }
      if (isArchivedWriteError(message, code)) {
        await markWriteBlocked(item, "archived", tracker?.name);
        continue;
      }
      const next: PendingWrite = { ...item, attempts: item.attempts + 1 };
      await updateQueueEntry(next);
      if (next.attempts < MAX_QUEUE_ATTEMPTS) break;
    }
  }
  return { saved, signedOut: false };
}
