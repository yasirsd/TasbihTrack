import { describe, expect, it } from "vitest";
import { DATASET_SPECS, buildSyntheticDataset } from "./synthetic-data.mjs";

describe("synthetic datasets", () => {
  it("builds the requested small, medium, and large sizes", () => {
    for (const size of ["small", "medium", "large"]) {
      const data = buildSyntheticDataset(size);
      expect(data.trackers).toHaveLength(DATASET_SPECS[size].trackers);
      expect(data.entries).toHaveLength(DATASET_SPECS[size].entries);
      expect(data.username.startsWith("bench_")).toBe(true);
      expect(data.entries.every((entry) => /^\d{4}-\d{2}-\d{2}$/.test(entry.entryDate))).toBe(
        true,
      );
    }
  });

  it("includes completed goals and deterministic dates", () => {
    const data = buildSyntheticDataset("small");
    expect(data.trackers.some((tracker) => tracker.status === "completed")).toBe(true);
    expect(buildSyntheticDataset("small").entries[0].entryDate).toBe(data.entries[0].entryDate);
  });
});
