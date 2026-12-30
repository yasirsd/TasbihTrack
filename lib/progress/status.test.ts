import { describe, expect, it } from "vitest";
import {
  ARCHIVED_PROGRESS_MESSAGE,
  isArchivedProgressRejection,
  isConfirmedTrackerDeletion,
  trackerAcceptsNewProgress,
} from "./status";

describe("tracker progress status rules", () => {
  it("allows active, paused and completed goals", () => {
    expect(trackerAcceptsNewProgress("active")).toBe(true);
    expect(trackerAcceptsNewProgress("paused")).toBe(true);
    expect(trackerAcceptsNewProgress("completed")).toBe(true);
  });

  it("rejects archived goals with a restore explanation", () => {
    expect(trackerAcceptsNewProgress("archived")).toBe(false);
    expect(ARCHIVED_PROGRESS_MESSAGE).toMatch(/Restore it before adding progress/);
    expect(isArchivedProgressRejection(ARCHIVED_PROGRESS_MESSAGE)).toBe(true);
  });

  it("treats only an exact tracker-not-found result as confirmed deletion", () => {
    expect(isConfirmedTrackerDeletion("Tracker not found")).toBe(true);
    expect(isConfirmedTrackerDeletion("Failed to fetch")).toBe(false);
    expect(isConfirmedTrackerDeletion("Not signed in")).toBe(false);
    expect(isConfirmedTrackerDeletion("Tracker not found.")).toBe(false);
  });
});
