import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function read(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("phase 5C.1 lifecycle durability", () => {
  it("keeps a queued write when the tracker is deleted or archived", () => {
    const src = read("components/data/data-context.tsx");
    const addEntry = src.slice(src.indexOf("const addEntry"), src.indexOf("const updateEntry"));
    expect(addEntry).toMatch(/keepBlockedWriteIfNeeded/);
    const blocked = addEntry.slice(
      addEntry.indexOf("keepBlockedWriteIfNeeded"),
      addEntry.lastIndexOf("await dequeueWrite(id)"),
    );
    expect(blocked).toMatch(/keepBlockedWriteIfNeeded/);
    expect(blocked).not.toMatch(/dequeueWrite/);
    expect(read("lib/cache/pending-blocks.ts")).toMatch(/deleted \|\| archived|!deleted && !archived/);
    const helpers = read("lib/cache/pending-blocks.ts");
    expect(helpers).toMatch(/Tracker not found/);
    expect(helpers).toMatch(/blocked/);
    expect(read("lib/cache/flush-pending.ts")).toMatch(/markWriteBlocked/);
  });

  it("does not treat network or authorization failures as confirmed deletion", () => {
    const flush = read("lib/cache/flush-pending.ts");
    expect(flush).toMatch(/UnauthorizedError/);
    expect(flush).toMatch(/isDeletedWriteError/);
    expect(flush.indexOf("UnauthorizedError")).toBeLessThan(flush.indexOf("isDeletedWriteError"));
    expect(read("lib/cache/pending-blocks.ts")).toMatch(/Tracker not found/);
  });

  it("removes a recovered contribution only after acknowledgement", () => {
    const src = read("components/progress/unsynced-recovery.tsx");
    const recover = src.slice(src.indexOf("async function confirmMove"), src.indexOf("async function confirmDiscard"));
    expect(recover.indexOf("recoverQueuedWrite")).toBeLessThan(recover.indexOf("dequeueWrite"));
    expect(read("lib/data/cloud/cloud-repositories.ts")).not.toMatch(/recoverQueuedWrite/);
  });

  it("discards only the selected pending contribution", () => {
    const src = read("components/progress/unsynced-recovery.tsx");
    const discard = src.slice(src.indexOf("async function confirmDiscard"));
    expect(discard).toMatch(/dequeueWrite\(queued\.id\)/);
    expect(discard).not.toMatch(/clearQueueForUser/);
  });

  it("loads recovery and restore preview only when needed", () => {
    const shell = read("components/app/app-shell.tsx");
    const profile = read("app/app/profile/page.tsx");
    expect(shell).toMatch(/unsynced-recovery/);
    expect(profile).toMatch(/previewRestoreAction/);
    expect(profile).toMatch(/Export Current Data/);
    expect(profile).toMatch(/Confirm Restore/);
    expect(profile).toMatch(/listQueue/);
  });

  it("enforces archived rejection on the server", () => {
    const action = read("lib/server/actions/entry-actions.ts");
    expect(action).toMatch(/assertTrackerAcceptsNewProgress/);
    expect(action).toMatch(/reconcileTrackerProgress/);
    expect(action).toMatch(/rejectedCreate/);
    expect(read("lib/data/cloud/cloud-repositories.ts")).toMatch(/result\.rejected/);
  });
});
