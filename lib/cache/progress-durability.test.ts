import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function read(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("progress write durability", () => {
  it("persists the operation UUID before the online createEntry call", () => {
    const src = read("components/data/data-context.tsx");
    const addEntry = src.slice(src.indexOf("const addEntry"), src.indexOf("const updateEntry"));
    const enqueueAt = addEntry.indexOf("await enqueueLocal()");
    const createAt = addEntry.indexOf("cloudRepositories.createEntry");
    expect(enqueueAt).toBeGreaterThan(-1);
    expect(createAt).toBeGreaterThan(enqueueAt);
    expect(addEntry).toMatch(/await dequeueWrite\(id\)/);
  });

  it("keeps a queued write when the session expires during save", () => {
    const src = read("components/data/data-context.tsx");
    const addEntry = src.slice(src.indexOf("const addEntry"), src.indexOf("const updateEntry"));
    const unauthorized = addEntry.slice(
      addEntry.indexOf("UnauthorizedError"),
      addEntry.indexOf("isNetworkError"),
    );
    expect(unauthorized).not.toMatch(/dequeueWrite\(id\)/);
  });

  it("sends the device calendar date with starting progress", () => {
    const sheet = read("components/trackers/create-tracker-sheet.tsx");
    const action = read("lib/server/actions/tracker-actions.ts");
    expect(sheet).toMatch(/entryDate:\s*todayKey\(\)/);
    expect(action).toMatch(/parsed\.entryDate \?\? todayLocalKey\(\)/);
  });

  it("refuses backup restore while unsynced writes remain", () => {
    const profile = read("app/app/profile/page.tsx");
    expect(profile).toMatch(/pendingCount > 0/);
    expect(profile).toMatch(/Sync pending progress first/);
  });
});
