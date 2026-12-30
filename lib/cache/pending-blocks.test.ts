import { describe, expect, it } from "vitest";
import { isArchivedWriteError, isDeletedWriteError } from "@/lib/cache/pending-blocks";

describe("pending write classification", () => {
  it("treats only an exact tracker-not-found message as confirmed deletion", () => {
    expect(isDeletedWriteError("Tracker not found")).toBe(true);
    expect(isDeletedWriteError("omitted", "tracker_not_found")).toBe(true);
    expect(isDeletedWriteError(" Tracker not found ")).toBe(true);
    expect(isDeletedWriteError("Failed to fetch")).toBe(false);
    expect(isDeletedWriteError("Unauthorized")).toBe(false);
    expect(isDeletedWriteError("This goal is archived. Restore it before adding progress.")).toBe(false);
  });

  it("treats the archived restore message as a blocked write", () => {
    expect(isArchivedWriteError("This goal is archived. Restore it before adding progress.")).toBe(true);
    expect(isArchivedWriteError("omitted", "archived")).toBe(true);
    expect(isArchivedWriteError("Tracker not found")).toBe(false);
    expect(isArchivedWriteError("Network error")).toBe(false);
  });
});
