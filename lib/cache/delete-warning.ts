import { listQueue } from "@/lib/cache/local-cache";
import { formatNumber } from "@/lib/format";

export async function unsyncedDeleteWarning(
  userId: string | undefined,
  trackerId: string,
  trackerName: string,
  fallback: string,
): Promise<string> {
  if (!userId) return fallback;
  const queued = await listQueue(userId).catch(() => []);
  const unsynced = queued.filter((item) => item.trackerId === trackerId);
  if (unsynced.length === 0) return fallback;
  const total = unsynced.reduce((sum, item) => sum + item.amount, 0);
  return `Delete "${trackerName}"? ${formatNumber(total)} unsynced recitations will stay on this device.`;
}
