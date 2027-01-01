import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function read(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("history performance invariants", () => {
  it("does not load the full account on History or tracker detail", () => {
    expect(read("app/app/history/page.tsx")).not.toMatch(/useEnsureEntries|listEntriesAction/);
    expect(read("app/app/tracker/[id]/page.tsx")).not.toMatch(/useEnsureEntries|listEntriesAction/);
    expect(read("components/data/data-context.tsx")).not.toMatch(/listEntries\(/);
    expect(read("lib/server/actions/tracker-actions.ts")).not.toMatch(/listEntriesAction|listEntryRows/);
    expect(read("lib/data/cloud/cloud-repositories.ts")).not.toMatch(/listEntries/);
    expect(read("lib/server/actions/backup-actions.ts")).toMatch(/from progress_entries where user_id = \$1 and deleted_at is null/);
    expect(read("lib/server/actions/history-actions.ts")).toMatch(/limit \+ 1/);
    expect(read("lib/history/page.ts")).toMatch(/created_at desc, id desc/);
    expect(read("components/history/use-history-pages.ts")).toMatch(/readHistoryCache/);
    expect(read("lib/cache/local-cache.ts")).toMatch(/history:\$\{userId\}/);
    expect(read("app/app/profile/page.tsx")).toMatch(/clearHistoryCache/);
  });

  it("keeps dashboard startup on packed daily totals", () => {
    expect(read("lib/server/actions/tracker-actions.ts")).toMatch(/listDashboardAction/);
    expect(read("components/data/data-context.tsx")).toMatch(/listDashboard/);
    expect(read("app/app/dashboard/page.tsx")).not.toMatch(/listHistoryPage|useHistoryPages/);
  });

  it("keeps confirmed History summaries separate from pending overlays", () => {
    const pager = read("components/history/use-history-pages.ts");
    expect(pager).toMatch(/summaryRef\.current = nextSummary/);
    expect(pager).not.toMatch(/summaryRef\.current = summary/);
    expect(read("components/data/data-context.tsx")).toMatch(/overlayUnconfirmedPending/);
    expect(read("components/app/app-shell.tsx")).toMatch(/Couldn&apos;t open your tracker/);
    expect(read("components/app/app-shell.tsx")).not.toMatch(/fixed inset-x-0 top-3/);
  });
});
