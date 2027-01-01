# 1011 Tracker · Phase 5E mobile performance, startup reliability and regression certification

1 January 2027 · Local development only · Synthetic accounts only

## Decision

**Phase 5E implementation and local certification are complete. Production remains unchanged.** Authenticated startup no longer waits on IndexedDB session-cache writes. Offline banners no longer cover the History heading. Pending totals include visible unsynced progress. History cursor pages keep microsecond timestamp order. Four mobile timing targets remain misses. No production database access, production backup, production migration, owner provisioning, Vercel change, production push or deployment was performed.

Start with this review, the [standalone HTML](PHASE5E_REGRESSION_CERTIFICATION.html), [Phase 5D review](PHASE5D_PERFORMANCE_REVIEW.md), [roadmap](ROADMAP.md) and [engineering guide](../AGENTS.md).

## Executive summary

Phase 5D recorded intermittent `timeout prime` failures in the official production-build harness. One dump showed `/app/dashboard`, `document.readyState` complete, dashboard SQL finished, service worker enabled, and **Preparing your journey…** still on screen. The authenticated shell waited for `AuthProvider` initialization, and that initialization waited for IndexedDB `writeCachedSession`. Returning users now paint from the server bootstrap session immediately. Cache writes are fire-and-forget. If initialization produces no session within 8 seconds, the shell shows a recoverable error and does not clear queued writes.

The same phase corrected two confirmed mobile UI defects, removed unused unbounded History downloads, fixed a cursor truncation that could skip rows, and replaced the History measurement heuristic that treated any `entryDate` response as a full-account dump.

The official 30-sample harness later completed with 0 full-History fetches. History first-page and subsequent-page POSTs are 14,501 decoded bytes. Dashboard First Load JS remains 229 kB. Warm startup, throttled warm startup, throttled visual feedback and throttled end-to-end add remain above target.

## Baseline

| Item | Value |
| --- | --- |
| Local HEAD at start | `8ddceeb` on `main` |
| `origin/main` | `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` |
| Tests at start | 391 passing |
| Service worker at start | `1011-v12` |
| Production | Unchanged at `abf9e4c`, `/sw.js` `1011-v8` |
| Working tree leftovers preserved | `tsconfig.tsbuildinfo`, inherited scratch scripts, later screenshot overwrites from browser suites |
| Aggregate counts at 5E start | users=5, trackers=39, entries=20,626, events=293 |
| Measured production build | `732QNrwujlBhdooo2vmDc`, SW `1011-v13` |
| Later gate rebuild | `jLZROC9GaivQaXK_elaF4`, same source, SW `1011-v13` |
| Dataset during 30-sample certification | entries grew from 20,788 before the successful harness to 21,148 after it |

Browser suites append synthetic `+1` entries. Before-and-after timings are not from identical dataset sizes. The Phase 5D History page size comparison is 14,198–14,242 bytes versus 14,501 bytes after microsecond timestamps were preserved.

## Startup timeout root cause

The Phase 5D hang was an application auth-shell wait, not a History download.

1. `/app` layout redirected unsigned users, but `AppShell` still rendered **Preparing your journey…** while `loading || !session`.
2. `AuthProvider` started with `loading=true` even when the server had already provided the signed-in user.
3. `CloudAuthService.init()` awaited IndexedDB session-cache persistence before the shell could leave the loading screen.
4. The official harness waited up to 30 seconds for `synthetic goal 1` and an enabled Add Progress button. Dashboard SQL could finish while the shell was still on the loading screen.

The harness `waitFrame(..., "prime")` path is service-worker enabled. Cold navigation bypasses the worker. That matches the Phase 5D dumps.

Phase 5E changed the authenticated path so a server bootstrap session is available on first paint. `init()` emits that session and writes the cache without blocking. Unsigned `/offline` restore still waits for cache initialization. After 8 seconds without a session, the shell shows **Couldn't open your tracker**, states that saved progress remains on the device, and offers Try again. Queued writes are never cleared to repair startup.

`/app` still redirects unsigned users to `/`. The recoverable error is therefore hard to screenshot on a production navigation after cookie clear; the captured `startup-recovery-390.png` is the sign-in page. The error UI is implemented and covered by unit tests.

### Investigation matrix

| Check | Result |
| --- | --- |
| Pre-fix diagnostic, 40+20 cycles | Hang not reproduced |
| Post-fix reliability, 100 mixed cycles, build `_ryYsMGnBFmea9PL152od` | 0 failures, 114 samples |
| Post-fix reliability, 100 mixed cycles, build `732QNrwujlBhdooo2vmDc` | 0 failures, 114 samples |
| Official 30-sample harness, first run | `timeout prime` at mobile `bench_medium` sample 16. Login and cold succeeded. Dashboard SQL for the prime navigation finished at 08:29:35Z. The harness then waited 30 seconds. No UI dump was captured on that run |
| Polling replica of login/cold/prime/add, 46 samples | 0 failures |
| Full official-sequence replica with rAF `waitFrame`, 28 samples | 0 failures |
| Official 30-sample harness, second run, dump-on-timeout added | Pass, 360 samples, 0 prime timeouts |

The first certification failure is recorded. Timeouts were not increased. The later passing run does not erase the earlier failure. After the auth-shell fix, two 100-cycle reliability suites and the second official harness did not reproduce the hang. The remaining unexplained event is the first 30-sample `timeout prime`, whose UI state was not dumped.

Reliability coverage included `bench_small` and `bench_large`, cold and prime, service worker on and off, throttling, reloads, rapid History/dashboard navigation, and the official cookie-clear login path.

## Confirmed defects and fixes

| Defect | Fix |
| --- | --- |
| Authenticated startup blocked on IndexedDB session cache | Paint from server bootstrap; cache writes no longer block `init()` |
| Startup failure could leave **Preparing your journey…** indefinitely | 8-second recoverable error; queued writes retained |
| Offline and sync banners overlapped the History heading | Banners moved into document flow in `AppShell` |
| History Today/All time ignored visible pending progress | Effective totals include unconfirmed pending amounts and show `includes N pending` |
| Dashboard reload wiped the pending overlay | Unconfirmed pending UUIDs are reapplied after `listDashboard` |
| History cursor used millisecond `Date` values | Page SQL returns microsecond UTC text; cursors keep full precision |
| `listEntriesAction` remained an unbounded download | Action and `listEntryRows` removed. Backup export still reads `progress_entries` directly |
| `ensureEntries` compatibility path | Remains a no-op so leftover callers cannot download the account |
| Official `historyFull` heuristic | Full History is now a History POST with more than 80 `entryDate` keys; a bounded page has 1–80 |

Pending UUIDs are counted once. Confirmed IDs returned by `historySummary` are excluded from the overlay. Lost acknowledgements therefore do not double-count after the server row exists.

## History pagination verification

Disposable fixtures were walked completely and compared with SQL. `tasbihtrack_dev` was not reseeded.

| Fixture | SQL rows | Walked | Pages | Duplicates | Order match |
| --- | --- | --- | --- | --- | --- |
| Disposable 50,000 | 50,000 | 50,000 | 1,000 | 0 | yes |
| Disposable 100,000 | 100,000 | 100,000 | 2,000 | 0 | yes |
| `bench_small` after microsecond fix | 1,028 | 1,028 | 21 | 0 | yes |
| `bench_medium` | 3,829 | 3,829 | 77 | 0 | yes |
| `bench_large` | 15,808 | 15,808 | 317 | 0 | yes |

The first `bench_small` walk missed 2 of 1,028 rows because node-postgres returned `timestamptz` as a millisecond `Date`. Two rows differed only by microseconds. After the cursor fix the walk matched SQL. Same-date multi-page walks matched. A concurrent newer insert did not appear in a continued cursor walk and did not duplicate. Disposable databases were dropped.

The walk JSON `firstBytes` value of 4,101 is a reduced `{id,amount,entryDate}` mapping, not the official History POST. Official page size is 14,501 decoded bytes.

## Performance certification

Environment: local production build, Chrome headless, synthetic bench accounts, Windows, Node 22.23.4. Warmups were separate. Timing metrics were not redefined. `bench_large` at 390×844 is the certification viewport unless noted. Sample count is 30 unless noted.

Byte and payload targets:

| Target | Result | Status |
| --- | --- | --- |
| Initial History data ≤ 250 KB | 14,501 decoded bytes, n=30 | PASS |
| Subsequent History page ≤ 100 KB | 14,501 decoded bytes, 42 ms median, n=30 | PASS |
| Dashboard decoded data ≤ 75 KB | 65,216 bytes | PASS |
| Dashboard First Load JS ≤ 229 kB | 229,031 bytes, printed 229 kB | PASS |

Timing targets, `bench_large` 390×844:

| Target | Median | p95 | min | max | stdev | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Warm startup ≤ 150 ms | 158.6 ms | 200.1 | 140.1 | 208.4 | 16.1 | MISS |
| Throttled warm startup ≤ 600 ms | 739.1 ms | 836.4 | 624.5 | 842.4 | 56.7 | MISS |
| Visual feedback ≤ 50 ms | 30.8 ms | 37.3 | 28.2 | 38.0 | 2.7 | PASS |
| Throttled visual feedback ≤ 100 ms | 114.2 ms | 154.2 | 63.6 | 213.7 | 27.4 | MISS |
| End-to-end add ≤ 100 ms | 94.9 ms | 108.4 | 83.0 | 170.4 | 15.4 | PASS |
| Throttled end-to-end add ≤ 450 ms | 480.3 ms | 606.0 | 294.0 | 608.4 | 70.6 | MISS |

History navigation on the same viewport: 117.2 ms median. Official History-navigation decoded bytes remain about 983,441 because that figure includes JavaScript. History-route POST decoded bytes are 81,537, including the dashboard snapshot POST. Compressed History-navigation transfer is about 21,271 bytes. Dedicated History time-to-rows for `bench_large` is 77.6 ms median, n=30. Visible rows remain 50; DOM nodes 542.

`npm run benchmark` now measures the bounded History page beside the retained legacy full-account reference. For `bench_large` the page query was 1.38 ms / 51 rows; the legacy dump was 6.86 ms / 15,808 rows and 4,944,312 bytes.

### Remaining timing breakdown

A separate 10-sample profile used wall-clock polling, so its absolute numbers are higher than the official Performance API harness. It is used only to separate stages.

| Stage | Normal median | Throttled median |
| --- | --- | --- |
| Document complete after warm navigation | 54.2 ms | 159.4 ms |
| Ready after document complete | 104.5 ms | 620 ms |
| Dashboard POST | 30.9 ms | 158 ms |
| Add-progress POST | 8.7 ms | 136.2 ms |

Throttled warm startup is dominated by CPU-throttled hydration and dashboard rendering after the document completes, plus about 100 ms of emulated network latency on the dashboard POST. Dashboard readiness currently waits for `listDashboard` because cached trackers stay behind skeletons until reload finishes. Painting a cached dashboard earlier would change what warm startup measures and was not used to chase the 150 ms target.

Throttled visual feedback is the Add 1 button becoming disabled under 4× CPU. Unthrottled visual is 30.8 ms. Persistence still writes IndexedDB before the network call. The toast waits for the server confirmation, so end-to-end add includes IndexedDB, the create-entry POST and UI acknowledgement. Under the defined throttle, 100 ms latency each way plus 4× CPU leaves a measured 30.3 ms gap on the 450 ms target.

No timing target was redefined. No false save confirmation was added. IndexedDB durability remains before network submission.

## Reliability, regression and gates

| Check | Result |
| --- | --- |
| Automated tests | 398 passed, 55 files |
| Typecheck, lint, SQL lint, avatar verification | Pass |
| Production build | Pass. Dashboard First Load JS 229 kB |
| `npm run db:verify` | Pass. Check 13 UNKNOWN is expected locally |
| Schema summary | Check 7 WARNING and Check 10 UNKNOWN are expected locally |
| Migration rehearsal through 0008 | Pass. No 0009 |
| Isolated `npm ci` with lifecycle scripts | Pass. 507 packages, 0 vulnerabilities. Working `node_modules` preserved |
| Encrypted synthetic backup and isolated restore | Pass. Restored users=5, trackers=39, entries=20,666. `tasbihtrack_dev` unmodified |
| Phase 5C browser | 22 checks pass |
| Phase 5C.1 browser | 21 checks pass |
| Phase 4B recovery | 33 checks pass after the harness counted only `createEntry` flushes of the pending UUID |
| Offline PWA | Pass. SW `1011-v13`. Pending write survived worker update |
| CSP | Pass. 0 violations |
| `npm audit --omit=dev` and `npm audit` | 0 vulnerabilities |

Integrated local production-build coverage included registration and sign-in, remembered sessions, sign-out and account switching, password compatibility, forgot password, owner MFA and recovery, authenticator replacement, dashboard, tracker create and edit, add/edit/delete progress, paused and archived goals, completed and reopened goals, History, Insights, profile, appearance, offline operation, deleted-tracker pending recovery, restore preview, backup export and import, account deletion safeguards, and service-worker update. Production `1011-v8` remains the live baseline; local upgrade checks used earlier cache fixtures and preserved pending writes.

## Screenshots

Synthetic data only. Before evidence is the Phase 5D History screenshots.

![Phase 5D offline banner covering History](phase5d-screenshots/history-offline-390.png)

![Phase 5E offline banner above History](phase5e-screenshots/history-offline-390.png)

![Phase 5D pending totals](phase5d-screenshots/history-pending-390.png)

![Phase 5E pending totals](phase5e-screenshots/history-pending-390.png)

![Dashboard pending totals](phase5e-screenshots/dashboard-pending-390.png)

![Insights pending totals](phase5e-screenshots/insights-pending-390.png)

![History 320](phase5e-screenshots/history-320.png)

![History 360](phase5e-screenshots/history-360.png)

![History 390](phase5e-screenshots/history-390.png)

![History 430](phase5e-screenshots/history-430.png)

![History tablet](phase5e-screenshots/history-tablet-768.png)

![History dark](phase5e-screenshots/history-dark-390.png)

![Dashboard](phase5e-screenshots/dashboard-390.png)

![Dashboard dark](phase5e-screenshots/dashboard-dark-390.png)

![Insights](phase5e-screenshots/insights-390.png)

![Profile](phase5e-screenshots/profile-390.png)

![History pagination](phase5e-screenshots/history-older-390.png)

![History cached after sync error](phase5e-screenshots/history-error-390.png)

![Sign-in after unsigned app redirect](phase5e-screenshots/startup-recovery-390.png)

## Remaining limitations

- Warm startup, throttled warm startup, throttled visual feedback and throttled end-to-end add remain above target.
- Dashboard skeletons can remain until `listDashboard` finishes. Auth startup now has an 8-second recovery path; a hung dashboard reload does not yet have a separate timeout.
- The first 30-sample certification run failed `timeout prime` without a UI dump.
- `history-loading-390.png` captured an already loaded History page, not the skeleton.
- Offline History is a recent cached page, not the complete account.
- `npm run db:dev` currently starts the embedded cluster only on Windows.
- Passing these checks does not prove every physical device, installed PWA keyboard or storage quota.
- Production remains on `abf9e4c`. Migrations 0006–0008 have been applied only on the local cluster.

## Physical-device checks still required

- Installed PWA layout, status bar and safe areas on a phone
- Mobile keyboard over Add Progress and sign-in
- Offline reopen after a real service-worker update from production `1011-v8`
- Startup on a slow phone with an existing IndexedDB queue
- VoiceOver / TalkBack labels for pending totals and recovery actions

## Recommendations

**A. Personal tracker local development completion.** Local personal-tracker work is complete enough to stop feature development on this track. Remaining items are timing misses, installed-device checks, and the dashboard-reload timeout. Those are follow-ups, not missing History or offline durability work.

**B. Readiness to begin Group Tasbih development.** Group Tasbih can be designed after owner approval. Implementation should wait until the owner accepts the remaining personal-tracker timing misses and the production migration plan. No group schema exists.

**C. Production release readiness.** Not ready. Production is still `abf9e4c` with schema through 0005. A production release needs a fresh encrypted production backup, migrations 0006–0008, owner provisioning, and explicit deploy authorization. A timing-target miss is not by itself a data-loss finding or a production blocker, but this tree is not a production candidate until those release steps are authorized.

## Local commits

Phase 5E source, tests, screenshots and this review are committed on local `main` after `8ddceeb`. GitHub `main` remains `abf9e4c` until a later authorized production release. Development synchronization uses `development/phase5-sync` so a GitHub push does not deploy production.
