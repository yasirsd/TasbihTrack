/**
 * Deterministic synthetic datasets for isolated development and benchmarks.
 * Names and notes are fictional. No real family accounts are used.
 */

export const SYNTHETIC_PASSWORD = "DevOnly-1011-local";

export const DATASET_SPECS = Object.freeze({
  small: { username: "bench_small", trackers: 3, entries: 100 },
  medium: { username: "bench_medium", trackers: 10, entries: 3000 },
  large: { username: "bench_large", trackers: 25, entries: 15000 },
});

function pad(n) {
  return String(n).padStart(2, "0");
}

export function dateKeyFromOffset(daysAgo, today = new Date("2026-12-27T00:00:00")) {
  const d = new Date(today);
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * @param {"small"|"medium"|"large"} size
 */
export function buildSyntheticDataset(size) {
  const spec = DATASET_SPECS[size];
  if (!spec) throw new Error(`Unknown dataset size: ${size}`);

  const trackers = [];
  for (let i = 0; i < spec.trackers; i += 1) {
    const completed = i === spec.trackers - 1 || (i % 7 === 0 && i !== 0);
    trackers.push({
      key: `${size}-tracker-${i + 1}`,
      name: `Synthetic goal ${i + 1}`,
      arabicText: i % 2 === 0 ? "سُبْحَانَ ٱللَّٰهِ" : "ٱلْحَمْدُ لِلَّٰهِ",
      description: `Fictional tracker ${i + 1} for ${size} benchmark data.`,
      targetCount: completed ? 200 + i * 10 : 1000 + i * 250,
      dailyTarget: 33 + (i % 5) * 10,
      targetDate: dateKeyFromOffset(-30 - i),
      status: completed ? "completed" : i % 11 === 0 && i !== 0 ? "paused" : "active",
      isPinned: i === 0,
      sortOrder: i,
    });
  }

  const entries = [];
  for (let i = 0; i < spec.entries; i += 1) {
    const tracker = trackers[i % trackers.length];
    const daysAgo = spec.entries > 200 ? i % 720 : i % 40;
    entries.push({
      trackerKey: tracker.key,
      amount: 10 + (i % 40),
      entryDate: dateKeyFromOffset(daysAgo),
      note: i % 17 === 0 ? `Synthetic note ${i + 1}` : null,
    });
  }

  return {
    size,
    username: spec.username,
    password: SYNTHETIC_PASSWORD,
    firstName: "Synthetic",
    lastName: size,
    gender: "prefer_not_to_say",
    trackers,
    entries,
  };
}

export function datasetPayloadBytes(dataset) {
  return Buffer.byteLength(JSON.stringify(dataset), "utf8");
}
