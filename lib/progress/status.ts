import type { TrackerStatus } from "@/lib/data/types";

export const ARCHIVED_PROGRESS_MESSAGE =
  "This goal is archived. Restore it before adding progress.";

export const TRACKER_NOT_FOUND_MESSAGE = "Tracker not found";

export function trackerAcceptsNewProgress(status: TrackerStatus | string): boolean {
  return status !== "archived";
}

export function isConfirmedTrackerDeletion(message: string): boolean {
  return message.trim() === TRACKER_NOT_FOUND_MESSAGE;
}

export function isArchivedProgressRejection(message: string): boolean {
  return message.includes("archived") && message.includes("Restore it");
}
