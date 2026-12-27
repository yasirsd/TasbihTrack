# 1011 Tracker · Phase 3 performance review

27 December 2026 · Local production build · Synthetic data only

## Decision

GO for Phase 4 design review. Implementation still requires the owner's decision. NO-GO for production. The local performance work is testable, but live schema, backup, deployment and installed-device behavior remain unverified.

The large dashboard response was 65,118 decoded bytes at 390×844. Its warm median was 143 ms and the throttled median was 699 ms. Submit feedback took 55 ms on ordinary mobile and 119 ms under throttling. The limited large account missed the 100 ms target. The main remaining data cost is History. It still transfers the full account when requested.

## Recovery and Git reconciliation

The checkout was C:/Users/KIRAN/Documents/GitHub/TasbihTrack on main, tracking origin/main at github.com/yasirsd/TasbihTrack. Before remote inspection all three refs (main, origin/main and origin/HEAD) were 17da9ddbb96e7b03a1abd957a484b7e67a461e91. Read-only ls-remote confirmed it. The merge base was the same commit. One worktree, no staged changes, no stashes. No root README, AGENTS.md, nested agent file, Cursor project rules, separate Phase 2C or Phase 3A reports were found.

The clone began at 69e3575. The origin/main reflog shows a push to 95fdb30 at 11:26:03 IST after 12 commits, then a push to 17da9dd at 12:57:33 IST after three more. Both on 27 December. The reported ahead counts were snapshots before these updates. All 15 commits remain reachable in order. No sign of a rewrite or different checkout. No push or production access during this review.

At takeover ten tracked source/test files and generated tsconfig.tsbuildinfo were modified. Two draft tests, three measurement scripts and nine scratch probes were untracked. Cursor had started the auth race guard, snapshot replay, sheet fixes, SQL logging and SW v7. Its draft allowed navigation caching and still discarded failed writes. The ignored two-sample mobile result, PWA output, traces and SQL log were preserved locally. No unrelated owner edits could be positively identified. Scratch probes and the original build-info file remain outside these commits. Port 3011 was free, with only the project cluster on 127.0.0.1:55432 relevant to testing. No unrelated service was stopped.

## What changed

| Area | Status | Evidence |
| --- | --- | --- |
| Phase 2C | New local reference | No trustworthy pre-optimization browser timings. Recovered runs used wall time for some events and weak readiness checks. |
| Phase 3A | Implemented and verified locally | Server bootstrap, request-scoped session reads, stale-init guard, conditional last-seen SQL and login navigation. |
| Phase 3B | Implemented and verified locally | Preserved daily aggregation and recent amounts. Added lossless dictionary encoding, scoped detail reads and seven-day timeline increments. |
| Phase 3C | Partial certification | Tested mobile Chrome, account change, reconnect, durable retries and a generic SW fallback. Native installation and hardware testing remain open. |
| Security | Partial safeguards | Next and Sharp patches retained, stricter import bounds and local database checks. One high runtime advisory remains. |
| Future features | Design only | No password recovery, groups, migration or UI redesign. |

The original tests, bom1 pin, package overrides, encrypted local utilities, server authorization and avatar rules remain. The takeover also corrected a misleading active-goal denominator, prevented a paused goal from being silently replaced in a draft and kept SQL date precision in fallback backups. A screenshot exposed overlapping offline and pending notices. The offline UI now displays one pending notice.

## Authentication and isolation

The server reads the HttpOnly cookie and checks the hashed session token, expiry and user in PostgreSQL. Session projections omit password_hash. Credentials still use bcrypt cost 12. React cache shares a lookup within one render. Independent actions call requireUser again. A fresh row skips the UPDATE entirely. A due row still uses a guarded 15-minute predicate. Session write counts below are statements, not a count of changed rows.

Previously the server gate was followed by client session initialization and a dashboard action. The root now passes the public session to the provider, avoiding the separate initial current-user request. Signed-out /app requests redirect. A server-action cookie update and a client navigation could compete at sign-in. The welcome page lets the form handle that transition, with a guarded fallback. Logout clears local identity and snapshot, retains queued writes and retries server logout if disconnected. The ordinary dashboard uses two fresh session reads and three data queries. A cross-tab account mismatch in returned rows triggers session refresh.

## Payload analysis

| Account | Entries | Full raw | Raw summary | Mapped | Packed | Flight |
| --- | --- | --- | --- | --- | --- | --- |
| small | 149 | 48,034 | 19,712 | 10,992 | 3,428 | 3,659 |
| medium | 3,038 | 953,278 | 111,713 | 72,807 | 23,575 | 24,116 |
| large | 15,036 | 4,704,992 | 473,453 | 343,768 | 63,562 | 65,118 |

All sizes are bytes. Full and raw summary use PostgreSQL rows. Mapped and packed use the application JSON shape, measured on identical rows. Flight is the browser-observed decoded dashboard action median for ordinary 390×844. The figures came from distinct runs with synthetic additions.

Earlier reported raw pairs were 32,819 → 19,252, 941,298 → 110,802 and 4,693,582 → 472,490. The original counts had changed before takeover (105 / 3,005 / 15,004 entries). The raw SQL benchmark includes repeated tracker UUIDs and recent rows. Its summary is not the actual response. Current large daily and recent reads were 15.75 and 13.79 ms in one local run. Earlier 14.76 and 13.57 ms are plausible single observations, not a measured trend.

In the large mapped snapshot, 3,607 daily rows across 720 dates occupied 326,949 bytes. Tracker objects used 12,184 and recent amounts 4,590. A dictionary of dates and IDs plus flat numeric triples reduced the daily part to 46,743 and the snapshot to 63,562 bytes (81.5% smaller). Retaining all dates preserves lifetime Insights and streaks. No shared personalized cache was added.

## Calculation and mutation parity

Five parity cases compare full entries with a JSON round trip through the actual packer. They cover same-day sums, backdating, edits, deletes, empty, paused, archived, completed and over-target goals, Sunday, month, year, IST midnight, leap day and 15,000 entries. They compare tracker totals, today, remaining, completion percentage and status, daily target, target-date pace, weekly and lifetime series, current streak and milestone thresholds. Longest streak uses a test-only consecutive-day calculation. The app has no separate longest-streak helper. This verifies equivalence, not independent business-rule correctness.

Double-clicking +2 committed a single increment. Offline +2 stayed +2 after reopening and server confirmation. After the second +2, a fresh document showed +4. Opening Add Progress caused no full account history read. Draft tests cover delayed tracker arrival, same-tick submission, UUID reuse and explicit paused-goal selection.

## Browser measurements

| Profile | Account | Login | Cold | Warm | Back | History | Insights | Detail | Sheet | Feedback | Save |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mobile | small | 439 | 131 | 108 | 33 | 118 | 77 | 157 | 32 | 17 | 33 |
| Mobile | medium | 425 | 143 | 111 | 38 | 193 | 81 | 214 | 29 | 16 | 38 |
| Mobile | large | 469 | 175 | 143 | 57 | 491 | 94 | 307 | 40 | 55 | 59 |
| Narrow | small | 407 | 127 | 90 | 31 | 98 | 66 | 119 | 28 | 24 | 26 |
| Narrow | medium | 424 | 128 | 102 | 45 | 196 | 71 | 193 | 30 | 16 | 35 |
| Narrow | large | 468 | 168 | 146 | 57 | 509 | 103 | 290 | 41 | 54 | 61 |
| Desktop | small | 412 | 123 | 98 | 38 | 149 | 91 | 119 | 27 | 24 | 26 |
| Desktop | medium | 413 | 137 | 127 | 38 | 193 | 90 | 208 | 29 | 31 | 35 |
| Desktop | large | 461 | 174 | 156 | 61 | 486 | 102 | 310 | 41 | 56 | 60 |
| Limited | small | 1,263 | 1,426 | 459 | 178 | 727 | 302 | 673 | 106 | 52 | 209 |
| Limited | medium | 1,260 | 1,493 | 518 | 244 | 993 | 341 | 1,143 | 145 | 72 | 250 |
| Limited | large | 1,456 | 1,658 | 699 | 459 | 2,315 | 407 | 1,685 | 226 | 119 | 370 |

Each cell is a median in milliseconds, three observations per account and profile, 36 journeys. A p95 within a cell would just select the slowest of three, so no tail estimate is claimed. Mobile is 390×844, narrow 320×568, desktop 1440×900. Limited uses 390×844 with 4× CPU slowdown, 100 ms latency and 500,000 / 125,000 bytes per second down / up. Chrome headless on Windows, local Next production build and embedded PostgreSQL 17.12. No production latency is inferred.

Login starts at form submission. Cold uses an existing session with HTTP cache disabled and service worker bypassed. It retains IndexedDB and does not include launching the OS process. Warm repeats a primed dashboard navigation. The readiness frame requires synthetic goal text and an enabled, laid-out Add Progress button. Back uses the link from Insights. History requires rendered entry rows, detail waits for the target section and Insights for actual goal data. Sheet measures open to amount field. Feedback measures submit to first observed busy, closing or success frame. Save waits for success UI and a completed server action. Browser performance marks and timestamps determine latency. Tool runtimes are excluded.

## Network, SQL and rendering

| Action | SQL | Reads | Writes | Requests | Transfer | Decoded | JS | Long | LCP |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| login | 11 | 3 | 1 | 40 | 343,950 | 1,053,024 | 110 | 0 / 0 | 40 |
| cold | 5 | 2 | 0 | 35 | 322,101 | 990,421 | 68 | 0 / 0 | 96 |
| warm | 5 | 2 | 0 | 34 | 16,053 | 989,686 | 13 | 0 / 0 | 104 |
| dashboard | 0 | 0 | 0 | 12 | 0 | 78,510 | 47 | 0 / 0 | — |
| history | 7 | 3 | 0 | 30 | 453,902 | 5,211,982 | 92 | 1 / 66 | 92 |
| insights | 5 | 2 | 0 | 28 | 16,053 | 943,615 | 76 | 0 / 0 | 72 |
| tracker | 7 | 3 | 0 | 33 | 34,926 | 1,159,981 | 139 | 2 / 220 | 356 |
| add | 6 | 1 | 0 | 1 | 872 | 381 | 64 | 0 / 0 | — |

Large account, ordinary mobile. Counts and bytes are medians by scenario. Reads and writes refer to sessions. SQL includes transaction statements. Login network includes loading the sign-in page. CDP counts completed requests through a 160 ms settling window, including cached resources and prefetches. Transferred bytes can be zero with cached resources. JS is the observed ScriptDuration delta in ms, long shows count and total ms above the browser long-task threshold. LCP is the latest observed document candidate, not a dashboard readiness metric. Client navigation and add have no new document LCP.

Across all 36 journeys, 0 showed a full-entry SELECT outside History. The large History action returned 4,278,699 decoded bytes versus 171,059 for the scoped detail rows. Detail also restricts events by tracker ownership. The final online matrix preceded a change confined to offline notice presentation. The subsequent build and offline suite include that change.

## Offline, PWA and account tests

| Scenario | Local result |
| --- | --- |
| Installability | PASS · Chrome reported no manifest installability errors. OS install unverified. |
| Offline restart | PASS · New tab, visible synthetic dashboard, one pending ID and a single notice. |
| Sync and retry | PASS · +2 after reopen and reconnect, +4 after second submission and reload. Fifth failure retained, manual retry persisted exactly once. |
| Identity | PASS · Logout, second account with its own ten trackers, original queue untouched. Real database expiry and revocation redirected to sign-in. |
| Worker | PASS · Legacy cache removed on activation with queue UUID preserved. No cached /app documents or detected personalized HTML. |

A fresh synthetic Chrome profile used the manifest start URL. The test stopped its own server, went offline, queued a double-click, closed the original tab and opened a new tab under the worker. It restarted the server and verified reconciliation. A deliberate invalid synthetic record on attempt five remained in IndexedDB. The harness corrected that fixture and verified manual retry against the original ID and owner. Changing the worker script URL forced activation while a write was pending. An injected v5 cache was swept. The harness invalidated only its own sessions.

Worker v8 precaches /offline without credentials and refuses redirects. Live /app HTML is never stored. A remembered, unexpired local public identity can unlock the matching snapshot while offline. Online failures do not authorize fallback. Local storage remains accessible to someone with the same browser profile. Server revocation cannot be known while disconnected. Offline logout with deferred revocation, simultaneous tabs, interrupted acknowledgements, real upgrades from deployed binaries and a fully installed Android/iOS restart still require separate checks. Headless installability is not an OS install.

![Large synthetic dashboard](evidence/phase3/dashboard.png)

![Offline after reopening](evidence/phase3/offline.png)

## Quality and security gates

| Gate | Result |
| --- | --- |
| Tests | 275 passed across 34 files, including auth, isolation, queue, daily parity and sheet regressions. Prior 255 and 262 totals are historical. |
| Toolchain | Node 22.23.4, Next 15.5.31, React 19.2.8, TypeScript 5.9.3, Tailwind 3.4.19, pg 8.23.1, Sharp 0.35.6, Zod 3.25.76. |
| Static and build | Typecheck, Next lint, SQL lint for five migrations and both verification files, production build and 56 avatar PNGs passed. Next lint emits a deprecation notice. |
| Local database | 14 PASS and optional CLI history UNKNOWN. Consolidated script produced nine PASS, one WARNING for absent Supabase API roles and one UNKNOWN. |
| Backup | Encrypted synthetic archive authenticated. Isolated logical restore returned 3 users, 38 trackers, 18,131 entries and 285 events at drill time. No existing restore database replaced. pg_dump custom format unverified because the client was absent. |
| Audit | Runtime 1 high (Zod). Full 17 findings including 9 moderate, 3 high, 5 critical. No dependency upgrades. |

Zod 3 array.max(2) still visited all three items in a bounded probe. An early length refinement now gates item parsing for both import paths. Oversize test visits zero items. This mitigates the known exposure on those paths without resolving the advisory or limiting transport decoding.

Use docs/sql/verify-schema-summary.sql for one read-only status table. Local fixtures covered missing objects, wrong-table names, wrong predicate keys, changed checks, PUBLIC and inherited grants, missing columns and Supabase-like roles. The summary validates exact public catalog definitions, valid and ready indexes, role and column privileges and aggregate avatar leftovers. PostgreSQL formatting differences can require manual review. An absent, unreadable or empty optional history returns UNKNOWN. A recorded version alone does not establish application migration coverage.

## Remaining work and release boundaries

1. Before a release the owner needs a verified encrypted production backup, independent restoration, schema status and confirmation of the deployed revision, auto-deploy mapping and actual function region. The local bom1 declaration and owner-reported Mumbai database do not establish the live runtime.
2. Resolve the audit findings with compatible fixes and retest. Exercise real installed devices, disconnected logout, cache eviction, concurrent tabs, partial writes and old SW transitions. Keep failed records visible and recoverable.
3. Design server-side History pagination by date and stable ID, using daily aggregates for the calendar and bounded entry pages for the timeline. Keep per-user invalidation on add, edit, delete, restore and sync. The current seven-day display cap bounds date groups only.
4. Dashboard first-load JS is 228 kB with 103 kB shared. Profile sheet and celebration code before lazy loading. Re-measure first tap as well as startup. Preserve the responsive Clay experience.
5. Phase 1 investigation is recorded. Phase 2 has a local reference. Phase 3 has local evidence and open release checks. Phase 4 needs owner approval, Phase 5 has partial safeguards, Phase 6 remains design only and Phase 7 is blocked. See ROADMAP.md.

## Reproduction and history

Follow AGENTS.md in order. Run the benchmark and payload breakdown before the browser scripts. The browser matrix writes .local/cert-perf.json, the offline suite writes .local/cert-pwa.json. Preserve prior outputs first. These tests add synthetic entries, so row counts and byte sizes will drift. Raw traces remain local. Sanitized measurements are in evidence/phase3/metrics.json.

| SHA prefix | Commit in chronological order |
| --- | --- |
| 7368b40b469d | Make weeklyComparison tests deterministic across Sunday and timezone boundaries. |
| 9e50e897593b | Add Phase 1 investigation and Phase 2A baseline reports. |
| ef4cd56efedf | Pin Vercel functions to Mumbai bom1 to match the confirmed Supabase region. |
| 3020497eabaa | Record owner-confirmed Mumbai Free-plan environment, backup procedure, and read-only schema checks. |
| febcace6f2bf | Record owner-confirmed Vercel Hobby environment and the iad1 to Mumbai mismatch. |
| 4e9fcd003944 | Patch Next.js to 15.5.31 to close the Maintenance LTS security advisories. |
| 7237196c1682 | Patch Sharp to 0.35.6 to close the libheif and librsvg advisories. |
| 196f812c034c | Override source-map-js, postcss-selector-parser, and semver to patched compatible releases. |
| 6b0faa18e98f | Cap Zod backup and migration arrays so oversized payloads fail before per-item parsing. |
| 3d202f89611c | Add an isolated local Postgres environment and owner database utilities. |
| 6aaae1b3cbb1 | Keep lint parsing the local database declaration and keep backup passwords out of pg_dump arguments. |
| 95fdb303ab57 | Record Phase 2B development-readiness results, remaining owner actions, and deferred design work. |
| 1bae3cfd32a5 | Add a single-paste read-only schema summary for owner production verification. |
| dea044481bce | Reduce session lookup cost and measure a smaller dashboard summary payload. |
| 17da9ddbb96e | Load the dashboard from compact daily totals and keep personalized /app HTML off the service-worker cache. |
| 1eb9d35cb4b6 | Reject oversized imports before parsing items, pin local database and skip fresh session writes |
| 026f29fab9eb | Validate exact public schema constraints, index definitions and effective column grants |
| cac7c649a610 | Preserve date precision in synthetic backups and isolate restore drills |
| 499294a749e3 | Bootstrap public session once and reconcile login, logout and offline identity |
| fbc26a9f6f93 | Pack dashboard daily totals losslessly and support scoped tracker reads |
| de66b589826e | Recover offline dashboard and writes, bound timeline rendering and load only requested detail |
| 6173b1f80f80 | Keep drafts bound to the chosen goal and reject snapshots from another account |
| 00d80933eb6c | Measure synthetic browser milestones, local SQL and offline recovery in isolated Chrome |
| cb9bba82c1d4 | Show a single offline notice with pending count and check it on reopen |
| f08bc8d0f9cf | Report empty or inaccessible optional migration history as unknown |

History starts after clone base 69e3575. The documentation commit containing this review necessarily follows the list. Run git log --reverse --oneline 69e3575..HEAD to include it.

## Files changed

54 committed paths including this report. The inherited scratch probes and build information are excluded.

| Directory | Files |
| --- | --- |
| . | AGENTS.md |
| app/app/history | page.tsx |
| app/app/profile | page.tsx |
| app/app/tracker/[id] | page.tsx |
| app | layout.tsx, page.tsx |
| app/offline | page.tsx |
| components/app | app-shell.tsx |
| components/auth | auth-context.tsx, auth-form.tsx |
| components/dashboard | today-summary.tsx |
| components/data | data-context.tsx, use-ensure-entries.ts |
| components/progress | add-progress-sheet.test.tsx, add-progress-sheet.tsx |
| components | providers.tsx |
| components/pwa | offline-indicator.tsx, sync-indicator.tsx |
| docs | PHASE3_PERFORMANCE_REVIEW.html, PHASE3_PERFORMANCE_REVIEW.md, PROJECT_STATUS.md, ROADMAP.md |
| docs/evidence/phase3 | dashboard.png, metrics.json, offline.png |
| docs/sql | verify-schema-summary.sql |
| lib/auth | cloud-auth-service.ts, cloud-auth-session-race.test.ts, types.ts |
| lib/cache | local-cache.ts |
| lib/calculations | daily-parity.test.ts, packed-daily.ts |
| lib/data/cloud | cloud-repositories.ts |
| lib/pwa | sw-invariants.test.ts |
| lib/server/actions | auth-actions.ts, auth-schemas.ts, backup-schema.ts, bounded-array.test.ts, bounded-array.ts, migration-actions.ts, tracker-actions.ts |
| lib/server | db.ts, pg-config.mjs, pg-config.test.mts, session.ts |
| public | sw.js |
| scripts | benchmark.mjs, db-backup-verify.mjs, db-backup.mjs, phase3-browser-perf.mjs, phase3-offline-pwa.mjs, phase3-payload-breakdown.mjs, test-schema-summary.mjs |
| scripts/lib | phase3-local.mjs |
