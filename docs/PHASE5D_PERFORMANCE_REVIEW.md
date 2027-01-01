# 1011 Tracker · Phase 5D History optimization and mobile performance

1 January 2027 · Local development only · Synthetic accounts only

## Decision

**Phase 5D is complete locally. Production remains unchanged.** Large-account History no longer downloads the full account. The first History page for `bench_large` is about 14 KB decoded, totals stay independent of loaded pages, and offline queued writes remain durable. Four mobile timing targets remain unmet and are recorded as misses. No production database access, production backup, production migration, owner provisioning, Vercel change, push or deployment was performed.

Start with this review, the [standalone HTML](PHASE5D_PERFORMANCE_REVIEW.html), [Phase 5C.1 refinements](PHASE5C1_INTEGRITY_REFINEMENTS.md), [roadmap](ROADMAP.md) and [engineering guide](../AGENTS.md).

## Executive summary

History previously called unbounded `listEntriesAction` and transferred about 4.80 MB for a large synthetic account. The client then filtered, grouped and showed seven days. That path is replaced with cursor pagination on `(entry_date DESC, created_at DESC, id DESC)`, a default page of 50 rows, server day totals, and summary aggregates. Dashboard startup still uses packed daily totals. Insights, archive and dashboard statistics continue to use those packed totals, so all-time and today figures do not depend on how many History pages are loaded.

The official 20-sample production-build harness recorded History time falling from 563.3 ms to 125.7 ms on `bench_large` at 390×844. Dedicated History probes recorded first usable rows in 78.3 ms and a first-page POST of 14,198 decoded bytes. A subsequent page measured 14,242 decoded bytes and 46 ms median. Dashboard First Load JS remains 229 kB. No new index or migration was added.

Warm startup median 154.3 ms misses 150 ms. Throttled warm 703.6 ms misses 600 ms. Throttled visual 120.9 ms misses 100 ms. Throttled add 480.9 ms misses 450 ms. Thresholds were not weakened.

## Baseline

| Item | Value |
| --- | --- |
| Local HEAD at start | `ca29f82` on `main` |
| `origin/main` | `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` |
| Tests at start | 379 passing |
| Service worker at start | `1011-v11` |
| Production | Unchanged at `abf9e4c` |
| Working tree leftovers preserved | `tsconfig.tsbuildinfo`, Phase 4B screenshot, inherited scratch scripts |
| Aggregate counts at start | users=5, trackers=39, entries=19,269, events=293 |
| Before-change build | `CumNQO8jTr-CHJTwSIW8Y`, SW `1011-v11` |
| After-change measured build | `vCjXMvmSUqB_yHfoThYkY`, SW `1011-v12` |
| Later gate build | `Z0dMgRtBstrZ9O9YPx07V`, same source, SW `1011-v12` |

## What the existing benchmarks measure

| Tool | What it measures |
| --- | --- |
| `npm run benchmark` | Local calculation timings and isolated SQL timings. Its History payload is still the unbounded account dump, not the new page API. |
| `scripts/phase3-payload-breakdown.mjs` | Packed dashboard bytes versus a reconstructed full-history JSON dump. |
| `scripts/phase3-browser-perf.mjs` | Production-build Chrome timings. `history.decoded` is every decoded byte during History navigation, including JavaScript. `waitFrame(..., "prime")` waits up to 30 s for dashboard readiness after a warm navigation. |
| Dedicated History probe | Time until `li.clay-list-row` appears, History POST decoded/encoded size, DOM nodes, heap, filter response. |
| Subsequent-page probe | Load-more latency, second-page POST size, DOM nodes and heap after 100 rows. |

Dashboard First Load JS 229 kB is Next.js `getJsPageSizeInKb` for `/app/dashboard`. Before the change that value was 228,754 gzip-size bytes, pretty-printed as 229 kB. After the change it is 228,901 bytes, still 229 kB. The separately quoted 253,896 / 253,907 byte figure was a Node `zlib.gzipSync` sum of the layout, app layout and dashboard page union. After the later rebuild the same union is 236,895 zlib bytes. Those two methods are not interchangeable.

## Root cause

`useEnsureEntries()` on History mount requested every non-deleted entry for the signed-in account: `SELECT * FROM progress_entries WHERE user_id=$1 AND deleted_at IS NULL ORDER BY entry_date DESC, created_at DESC`, with no `LIMIT` and no `id` tie-breaker. Tracker detail requested that tracker’s full entry list. After History loaded, the full account was stored in memory and in the IndexedDB snapshot. `listEntriesAction` remains available, but History and tracker detail no longer call it. `ensureEntries` is now a no-op so leftover call sites cannot download the full account.

## Architecture after the change

```mermaid
flowchart TD
  open[Open History] --> page[listHistoryPage 50 rows]
  page --> totals[Day totals for dates on the page]
  page --> summary[All-time and today aggregates]
  page --> cursor[Cursor entry_date, created_at, id]
  cursor --> more[Load more or intersection]
  more --> page
  pending[IndexedDB write queue] --> overlay[Overlay pending UUIDs]
  overlay --> ui[Timeline with authoritative day headers]
  dash[Dashboard] --> packed[Packed daily totals]
  packed --> insights[Insights, archive, journey stats]
```

Server actions `listHistoryPageAction` and `historySummaryAction` derive ownership from the session, validate tracker ownership, clamp page size to 80, fetch `limit + 1` to decide `nextCursor`, and return ISO timestamps. Ordering uses a stable unique tie-breaker. Date and tracker filters run in SQL. The client pager uses a generation counter, an in-flight guard, pending-write overlay by UUID, and an IndexedDB History cache capped at 100 server rows per user and filter. Filter and scroll keys are scoped by `userId`. An unknown saved tracker filter resets to all goals.

Calendar intensity still uses context entries, which remain the synthetic daily rows while `entriesReady` is false. Selecting a day fetches only that date, paginating with limit 80.

## Query analysis

Existing indexes from `0001` were sufficient. No `0009` migration was added.

| Query | Plan | Time |
| --- | --- | --- |
| `bench_large` full-account dump | Sequential scan | about 10.7 ms after later growth |
| `bench_large` page of 50 | `entries_user_date_idx` + incremental sort | 0.20 ms |
| Disposable 50,000-row page | `entries_user_date_idx` | 0.18 ms |
| Disposable 100,000-row page before `ANALYZE` | Bitmap scan of all 100,000 rows | 28.8 ms |
| Same 100,000-row page after `ANALYZE` | `entries_user_date_idx` | 0.31 ms |
| Candidate cursor index at 100,000 rows | Index scan, 6,648 kB | 0.08 ms |

The candidate index was faster, but the existing index already served 50-row pages in under 1 ms after `ANALYZE`. A new index was not added. Scale databases were dropped after measurement. Remaining databases: `tasbihtrack_dev`, `tasbihtrack_restore`.

A 400-row walk on the 50,000-row fixture produced 0 duplicates. First and second mapped pages stayed about 12,988 bytes.

## Performance comparison

Local production build, Chrome headless, timezone Asia/Kolkata, `PHASE3_SAMPLES=20`, two dedicated-probe warmups kept separate from measured samples. Browser tests appended synthetic `+1` entries, so the dataset grew during measurement. Fixtures were not reseeded.

### History payload and rendering, `bench_large`

| Measure | Before | After | Target | Result |
| --- | --- | --- | --- | --- |
| First History page POST decoded | 4,368,693 bytes | 14,198 bytes | ≤ 250 KB | PASS |
| First History page POST encoded | 449,137 bytes | 2,913 bytes | — | — |
| Subsequent History page POST decoded | full account already loaded | 14,242 bytes, n=20 | ≤ 100 KB | PASS |
| Dedicated time to first History rows | 478.4 ms, p95 500.8, n=20 | 78.3 ms, p95 93.9, n=20 | — | — |
| Official harness History time | 563.3 ms, p95 591.5, n=20 | 125.7 ms, p95 145.9, n=20 | — | — |
| Filter response | 56.5 ms, p95 61, n=20 | 45.5 ms, p95 58, n=20 | — | — |
| Subsequent page latency | — | 46 ms, p95 60, n=20 | — | — |
| Visible rows / DOM nodes | 460 / 3,430 | 50 / 539 | bounded | PASS |
| Official History-navigation decoded bytes | 5,320,566 | 967,346 | includes JS | — |

`bench_small` first-page POST decoded 14,198 bytes after the change, versus 154,429 bytes before. Dedicated History time fell from 141.1 ms to 58.7 ms.

The official harness still reports `historyFull=20` after the change because `looksLikeFullHistory` is true whenever a History POST contains `entryDate`. That flag is a false positive. The History page POST is 14,242 bytes. The History-route POST sum is about 81,246 bytes because it also includes the dashboard snapshot POST.

### Dashboard and interaction, `bench_large` 390×844

| Measure | Before | After | Target | Result |
| --- | --- | --- | --- | --- |
| Dashboard decoded | 65,171 bytes | 65,210 bytes | ≤ 75 KB | PASS |
| Dashboard First Load JS | 229 kB | 229 kB | ≤ 229 kB | PASS |
| Warm startup | 147.7 ms, p95 184.3, stdev 13.8 | 154.3 ms, p95 198.7, stdev 19.8 | ≤ 150 ms | MISS |
| Cold startup | 165.9 ms, p95 181.4 | 182.6 ms, p95 233.1 | — | — |
| Progress visual | 30.9 ms, p95 32.0 | 30.7 ms, p95 34.0 | ≤ 50 ms | PASS |
| End-to-end add | 80.4 ms, p95 84.9 | 87.2 ms, p95 114.7 | ≤ 100 ms | PASS |
| Tracker detail | 360.4 ms | 71.1 ms | — | — |
| Dashboard back | 54.6 ms | 60.2 ms | — | — |

Warm startup is 4.3 ms over the 150 ms target. Dashboard page JS is still 197 B. History work did not add dashboard startup queries. The after-change sample also ran against a larger synthetic dataset and a higher standard deviation. No confirmed dashboard bottleneck was found that could be changed safely in this phase.

### Throttled `bench_large`, CPU 4× and constrained network

| Measure | Before | After | Target | Result |
| --- | --- | --- | --- | --- |
| Warm startup | 730.8 ms, p95 772.4 | 703.6 ms, p95 766.3 | ≤ 600 ms | MISS |
| History | 2,761.6 ms | 728.3 ms, p95 780.2 | — | — |
| Progress visual | 119.6 ms, p95 130.7 | 120.9 ms, p95 140.7 | ≤ 100 ms | MISS |
| End-to-end add | 485.1 ms, p95 510.9 | 480.9 ms, p95 509.5 | ≤ 450 ms | MISS |
| Tracker detail | 2,189.8 ms | 294.8 ms | — | — |

These throttled misses were already present before Phase 5D. History transfer is no longer the dominant throttled cost. Remaining opportunity is dashboard hydration and add-progress acknowledgement under CPU and network throttle, without changing measurement definitions.

## Failed runs, retries and harness notes

Every attempt was kept.

| Attempt | Result |
| --- | --- |
| Before 20-sample harness, first run | `timeout prime` at mobile `bench_large` sample 18 |
| Before 20-sample harness, retry | Success, n=20 all viewports |
| After History probe, first run | `bench_small` succeeded; `bench_large` warmup timed out because History restored a `bench_small` tracker filter. Filter and scroll keys were then scoped by `userId` |
| After 20-sample harness, after-perf-1 and after-perf-2 | `timeout prime` |
| After retry r3 | `timeout prime` at limited `bench_large` sample 18 |
| After retry r4 | `timeout prime` at desktop `bench_large` sample 9 |
| After retry r5 | `timeout prime` at mobile `bench_medium` sample 15 |
| After retry r7 | `timeout prime` at mobile `bench_large` sample 18 |
| Prime poll, 25 login/cold/prime cycles | Success, about 100 ms |
| Diagnostic dump on r8 | Path `/app/dashboard`, readyState complete, text “Preparing your journey…”, service worker enabled |
| After retry r9 | Success, all viewports n=20 |
| Subsequent-page browser, first run | CDP `Network.enable` failed on the browser-level websocket |
| Subsequent-page browser, `/json/list` page target | Success, n=20 |
| Phase 5C browser, first two runs | Restore dialog timed out. Phase 5C.1 restore preview is a server action; holding the pending write left that action queued. The harness now fails only `clientId` writes and waits for the current restore-block copy |
| Phase 5C browser, third run | Pass, 22 checks |
| Phase 5D screenshots, first run | Empty-account login waited for Add Progress, which that dashboard does not show |
| Phase 5D screenshots, retry | Pass, 16 images |

The recurring `timeout prime` is an intermittent service-worker-enabled auth-shell wait in the harness, not a consistent History delay. Cold and prime dashboard SQL completed while `waitFrame` was still waiting. Measurement definitions were not changed.

## Data integrity and offline behaviour

PostgreSQL remains the authoritative store. Progress writes still persist their UUID in IndexedDB before the network call. History overlays pending writes by UUID and adds pending amounts to day totals without double-counting confirmed rows. Restore clears the History cache. Snapshot clear also clears History cache. Account switch drops inactive History keys and leaves the write queue untouched.

Offline, History can show up to 100 cached server rows for the current user and filter, plus pending writes, labelled as cached on this device. Cached dashboard totals remain available. The complete account History is not stored offline. If there is no cache, History asks for a connection. A failed load shows Try again.

Phase 5C and 5C.1 browser suites, Phase 4B recovery, and the offline PWA suite passed after the History change. Service worker `1011-v12` controlled the page. Queued writes survived reload, reconnect, account switch, expired session and password reset.

## Scalability

Disposable databases, separate from `tasbihtrack_dev`:

| Fixture | First page | Second page | Walk | Duplicates |
| --- | --- | --- | --- | --- |
| 50,000 entries | 12,988 bytes, 50 rows | 12,986 bytes, 50 rows | 400 rows | 0 |
| 100,000 entries | 12,988 bytes, 50 rows | 12,990 bytes, 50 rows | 400 rows | 0 |

Initial History payload and rendering stay bounded as the account grows. Totals come from aggregates, not from loaded pages. Integration tests cover leap day 2024-02-29, identical timestamps, month and year boundaries, tracker filters, and account isolation. History summary `today` uses the client `todayKey()`, so the device calendar is preserved.

## Visual evidence

Production-build screenshots, synthetic accounts only:

![History loading](phase5d-screenshots/history-loading-390.png)
![History initial](phase5d-screenshots/history-initial-390.png)
![Large-account History](phase5d-screenshots/history-large-390.png)
![Loading older entries](phase5d-screenshots/history-loading-older-390.png)
![Older History after Load more](phase5d-screenshots/history-older-390.png)
![Filtered History](phase5d-screenshots/history-filtered-390.png)
![Empty History](phase5d-screenshots/history-empty-390.png)
![Offline cached History](phase5d-screenshots/history-offline-390.png)
![Pending contribution](phase5d-screenshots/history-pending-390.png)
![Corrected entry](phase5d-screenshots/history-corrected-390.png)
![History retry](phase5d-screenshots/history-retry-390.png)
![Dark mode](phase5d-screenshots/history-dark-390.png)
![320 px](phase5d-screenshots/history-320.png)
![360 px](phase5d-screenshots/history-360.png)
![430 px](phase5d-screenshots/history-430.png)
![Tablet](phase5d-screenshots/history-tablet-768.png)

The pending screenshot shows an offline `+9` overlay, day total `+30` from `21 + 9`, and the cached-History label. The corrected screenshot shows `+18` after editing that contribution, with today and all-time totals of 39. After Load more, yesterday’s header shows `+316` from the server day total.

## Aggregate counts

| Point | Users | Trackers | Entries | Events |
| --- | --- | --- | --- | --- |
| Phase 5D start | 5 | 39 | 19,269 | 293 |
| After before-change 20-sample harness | 5 | 39 | 19,566 | 293 |
| After later retries and diagnostics | 5 | 39 | 20,623 | 293 |
| After synthetic backup restore check | 5 | 39 | 20,623 | 293 |
| After PWA, integrity, recovery and screenshots | 5 | 39 | 20,626 | 293 |

Disposable `p5d*`, `p5c*` and `p5c1*` accounts were removed after the probes. Bench fixtures were not reseeded. `tasbihtrack_dev` was not reset.

## Verification

| Gate | Result |
| --- | --- |
| `npm test` | 391 passed, 53 files. The previous 379 tests remain |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. Dashboard 197 B / 229 kB. History 3.74 kB / 213 kB. Tracker 5.89 kB / 232 kB |
| `db:verify` | Pass. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` and fixture tests | Pass. Check 7 WARNING and check 10 UNKNOWN, expected locally |
| Recovery migration rehearsal | Pass, including additive 0008. No 0009 |
| Synthetic backup and isolated restore | Pass. `1011-local-20270101-125942.dump.enc`, users=5, trackers=39, entries=20,623, events=293 |
| Phase 5C browser integrity | Pass. 22 checks, after harness alignment with the 5C.1 restore preview |
| Phase 5C.1 browser integrity | Pass. 21 checks |
| Offline PWA | Pass. Service worker `1011-v12` |
| Account recovery Phase 4B browser checks | Pass. 33 checks |
| CSP compatibility | Pass. 0 `securitypolicyviolation` events on sign-in, dashboard, History, insights, profile and recovery |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` | 0 vulnerabilities |

## Remaining limitations

- Warm startup, throttled warm startup, throttled visual feedback and throttled end-to-end add remain above the Phase 5D targets.
- `listEntriesAction` is still unbounded if called. The UI no longer calls it.
- Offline History is a recent cached page, not the complete account.
- `npm run benchmark` still reports the old full-history dump size.
- The official harness `historyFull` flag is true for any History POST that contains `entryDate`.
- Passing these checks does not prove every device, browser or storage quota.
- Production remains on `abf9e4c`. Migrations 0006–0008 have been applied only on the local cluster.

## Files changed

- `lib/history/page.ts`, `lib/server/actions/history-actions.ts`, `components/history/use-history-pages.ts`
- `lib/history/page.test.ts`, `lib/history/page.integration.test.ts`, `lib/history/history-invariants.test.ts`
- `app/app/history/page.tsx`, `app/app/tracker/[id]/page.tsx`, `app/app/profile/page.tsx`
- `components/calendar/tasbih-calendar.tsx`, `components/calendar/utils.ts`, `components/data/data-context.tsx`
- `lib/cache/local-cache.ts`, `lib/cache/queue-isolation.test.ts`
- `lib/calculations/progress.ts`, `lib/calculations/progress.test.ts`
- `lib/data/cloud/cloud-repositories.ts`, `public/sw.js`
- `scripts/phase5c-integrity-browser.mjs`, `scripts/phase5d-screenshots.mjs`
- `docs/phase5d-screenshots/`
- `docs/PHASE5D_PERFORMANCE_REVIEW.md`, `docs/PHASE5D_PERFORMANCE_REVIEW.html`
- `docs/PROJECT_STATUS.md`, `docs/ROADMAP.md`, `AGENTS.md`

## Local commits

1. `024c8da` Load History in bounded pages while keeping exact totals.
2. `a08826e` Record the Phase 5D History optimization and performance review.

Production was not pushed.

## Recommended Phase 5E starting point

Investigate the remaining throttled dashboard and add-progress misses without changing measurement definitions. Keep Group Tasbih unimplemented. Production backup, migration, push and deployment remain unauthorized.
