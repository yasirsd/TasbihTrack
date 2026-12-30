# 1011 Tracker · Phase 5C data integrity review

30 December 2026 · Local development only · Synthetic accounts only

## Decision

**Phase 5C is complete locally. Production remains unchanged.** Personal Dhikr progress keeps a stable operation UUID, survives interrupted connectivity, and stays bound to the signed-in account. Two confirmed reliability defects were fixed: an in-flight online save could disappear on refresh, and a backup restore could discard unsynced writes. Starting progress now uses the device calendar date. No production database access, production backup, migration, owner provisioning, Vercel change, push or deployment was performed.

Start with this review, the [standalone HTML](PHASE5C_DATA_INTEGRITY_REVIEW.html), [Phase 5B review](PHASE5B_SECURITY_REVIEW.md), [roadmap](ROADMAP.md) and [engineering guide](../AGENTS.md).

## Executive summary

PostgreSQL `progress_entries` remains the authoritative store. IndexedDB holds a credential-free dashboard snapshot and a per-user offline write queue. A logical contribution is identified by a client UUID that becomes `progress_entries.id`. The server inserts with `ON CONFLICT (id) DO NOTHING` and returns the existing row on replay, with `newMilestones=[]` so celebrations do not repeat. Two separate contributions stay separate even when amount and date match.

The investigation confirmed two defects. First, an online save was written to IndexedDB only after a classified network error. Holding the server action, reloading, then aborting the request left neither a database row nor a queued write. Second, restore replaced tracker IDs while a pending write still targeted the old ID; after the probe the queued `+43` was gone and the account total was the backup’s `4`. Online saves are now queued before the network call and dequeued only after acknowledgement or a terminal rejection. Restore is refused while that account still has unsynced writes.

Starting progress previously dated the opening entry with the Node process calendar. At `2026-12-29T20:00:00Z`, Asia/Kolkata is already 30 December while UTC is still 29 December. The create-goal sheet now sends the device `todayKey()`.

A clean `npm ci` from the committed lockfile succeeded with Node 22.23.4 and npm 10.9.9 in an isolated temporary directory. The working `node_modules` tree was left untouched.

## Baseline

| Item | Value |
| --- | --- |
| Local HEAD at start | `96982d5` on `main` |
| `origin/main` | `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` |
| Tests at start | 348 passing |
| Production | Unchanged at `abf9e4c` |
| Working tree leftovers preserved | `tsconfig.tsbuildinfo`, Phase 4B screenshot, inherited scratch scripts |
| Aggregate counts at start | users=5, trackers=39, entries=18,868, events=291 |

## Progress data flow

```mermaid
flowchart TD
  ui[Add Progress sheet] --> clientId[Stable submission UUID]
  clientId --> validate[Client amount and date checks]
  validate --> optimistic[Optimistic dashboard totals]
  optimistic --> queue[IndexedDB write_queue by user]
  queue --> online{Device online?}
  online -->|no| pending[Pending until reconnect]
  online -->|yes| action[createEntryAction]
  action --> auth[Session-derived user]
  auth --> lock[Tracker row FOR UPDATE]
  lock --> insert[INSERT id ON CONFLICT DO NOTHING]
  insert --> totals[Sum amounts and milestone events]
  totals --> ack[Dequeue UUID]
  ack --> dash[Dashboard packed daily totals]
  dash --> history[History and tracker detail entries]
  dash --> insights[Insights from daily totals]
  totals --> journey[Journey events and celebrations]
```

Authoritative data: PostgreSQL. The dashboard reads packed daily totals and recent amounts. History and tracker detail request entry rows. Celebrations use the server `newMilestones` and `completed` flags from the first successful insert.

Existing guarantees that held under test:

- Double submit on one sheet records one row.
- Replay of the same UUID keeps the original amount and date.
- Identical amounts and dates with different UUIDs remain two rows.
- A UUID owned by another account fails closed with `Entry not found`.
- Concurrent inserts of one UUID create one row.
- Concurrent completion serializes on the tracker lock; one `completed` event and one 100% milestone remain.
- Queue reads use the `by_user` index. Account switch does not call `clearQueueForUser`.
- Password reset and session expiry leave the original user’s queue in place.

## Scenario matrix

| Scenario | Expected | Actual |
| --- | --- | --- |
| Accidental double submission | One row | Pass. Double-click stored `+5` once |
| Rapid repeated interaction | Sheet pending guard | Pass. Existing Add Progress tests still hold |
| Two identical contributions | Two rows | Pass. Three `+5` rows after the double-submit case |
| Request retry / same UUID | Original row kept | Pass. Replay with amount 99 kept amount 10 |
| Server commit then lost response | Same UUID replay | Pass. Conflict path returns the existing row |
| Refresh during saving | Write remains recoverable | Failed before the fix; pass after. Held queue length 1, then total `127 → 158` |
| Concurrent tabs | One row for one UUID | Pass |
| Independent device contexts | Each account keeps its own total | Pass. Account B stored `+8`; account A stayed isolated |
| Concurrent flush of one queued write | One server row | Pass |
| Repeated existing UUID | No second row, no celebration replay | Pass |
| Concurrent progress near completion | One completion | Pass. Totals 24 / target 20, one completion event |
| Record offline, reload, reconnect | Queue survives and syncs once | Pass |
| Multiple queued entries | All sync once | Pass. `+11`, `+13`, `+17` |
| Session expiration | Queue kept | Pass |
| Password reset while another device is offline | Queue kept, then flush under the same user | Pass. Phase 4B browser regression, 33 checks |
| Account switch and sign back in | Other account cannot see or flush the queue | Pass |
| Service-worker update with pending writes | Queue survives | Pass. Offline PWA checks |
| Import cancel | Data unchanged | Pass |
| Import with pending writes | Unsynced write preserved | Failed before the fix; restore now refused until sync |
| Repeated import | Replace, not merge | Pass. Totals become the backup |
| Malformed / version 1 backup | Rejected | Pass |
| Leap day and year boundaries | Exact `YYYY-MM-DD` | Pass. `2024-02-29`, `2025-12-31`, `2026-01-01` |
| Delete-account cancel | Account remains | Pass |
| Clean lockfile install | npm 10.9.9 succeeds | Pass. 507 packages, 0 audit findings |

## Confirmed defects and fixes

### 1. In-flight online save was not durable

Root cause: `addEntry` applied the optimistic total, then called the server. The UUID entered IndexedDB only when the device was offline or the error looked like a network failure. Reloading while the action was held aborted the request with an empty queue and no database row.

Fix: persist the pending write before the network attempt. Dequeue after acknowledgement. Keep the queue on network failure or session expiry. Dequeue and roll back only on a terminal rejection.

Regression: `lib/cache/progress-durability.test.ts`, browser check `refreshDuringSaveKeepsWrite`.

### 2. Restore could discard unsynced progress

Root cause: import deletes the signed-in user’s trackers and inserts new IDs. A queued write still pointed at the old tracker. In the probe the pending `+43` disappeared and the account total became the backup `4`.

Fix: Profile restore stops while `pendingCount > 0` and asks the user to sync first. The queue is left intact.

Regression: durability source test and browser check `importRefusedWhilePendingWriteExists`.

### 3. Starting progress used the server calendar date

Root cause: `createTrackerAction` dated the opening entry with `todayLocalKey()`, which follows the Node process timezone. Add Progress already sends the device date.

Fix: the create-goal sheet sends `entryDate: todayKey()`. The server uses that key when present and keeps `todayLocalKey()` only as a fallback.

Regression: `lib/validation.test.ts` and the durability source test.

### 4. Backup import silently skipped unmatched entries

Root cause: an entry whose `trackerExternalId` was absent from the file was skipped, and the action returned payload lengths rather than inserted counts. Malformed dates were left to the database.

Fix: version 2 backups now require `YYYY-MM-DD` entry dates and a matching goal in the same file. Unmatched entries fail validation and the transaction does not apply a partial restore.

Regression: `lib/server/actions/backup-schema.test.ts`.

No database migration was required.

## Aggregate counts

| Point | Users | Trackers | Entries | Events |
| --- | --- | --- | --- | --- |
| Phase 5C start | 5 | 39 | 18,868 | 291 |
| After before-change browser suite | 5 | 39 | 19,005 | 291 |
| After synthetic restore check | 5 | 39 | 19,008 | 291 |
| After after-change performance | 5 | 39 | 19,095 | 291 |

Disposable `p5c*` accounts were created for integrity probes and removed afterwards. Bench fixtures were not reseeded. Browser and PWA checks appended synthetic progress, which is why entry counts rose. `tasbihtrack_dev` was not reset.

## Offline synchronization evidence

Local production build `ysGc9DHaW9EcefLj5o2Co`, Chrome headless, 390×844, timezone `Asia/Kolkata`.

- Offline `+11` stayed queued across reload with the same UUID.
- Three queued writes synced once after reconnect. Dashboard today total 56 matched `5+5+5+11+13+17`.
- After account switch, the second account’s queue was empty and the first account’s goal was absent.
- After session deletion, the queued write remained until the original account signed in again.
- Two tabs flushing one UUID stored one row.
- Service worker version is now `1011-v10`. Personalized `/app` HTML stayed out of the shared cache.

Browser storage limits: IndexedDB can be evicted if the browser declines persistent storage. Profile still reports that state and offers Enable. Clearing site data removes unsynced writes. The application does not clear IndexedDB to repair sync.

![Synthetic dashboard before progress](phase5c-screenshots/dashboard-before-390.png)

![Offline pending write on a synthetic account](phase5c-screenshots/offline-pending-390.png)

![Dashboard after the queued writes synced](phase5c-screenshots/history-after-sync-390.png)

## Dates and daily totals

Client `todayKey()` and `toLocalDateKey()` use the device calendar. Add Progress sends that key. Offline writes keep the date recorded at entry time, including when they sync the next day.

`node-pg` returns `DATE` as a JavaScript `Date` at local midnight. Serializers format with local calendar parts. Under UTC, America/New_York and Asia/Kolkata, `2026-12-30`, `2024-02-29`, `2026-01-01` and `2025-12-31` all round-tripped correctly. Using `toISOString().slice(0, 10)` would shift Asia/Kolkata dates backward; the application does not do that.

Device timezone changes after a write keep the stored date key. A later “today” total follows the device’s current calendar.

## Import, export and deletion

Export is scoped to the signed-in user and writes `entry_date` as text. Import is a confirmed replace of that user’s trackers and entries, after the restore dialog. Cancel leaves data unchanged. Version 1 remains rejected, matching the existing release checklist. Older cloud backups are not a supported import format.

Account deletion clears only that user’s queue after the server delete succeeds. Sign-out does not clear the queue.

## Dependency installation

`npm ci --ignore-scripts` from `package.json` and `package-lock.json` succeeded in `%TEMP%\tasbihtrack-phase5c-npm-ci` with Node 22.23.4 and npm 10.9.9. Exit code 0, 507 packages, lockfile version 3, 0 vulnerabilities. The Phase 5B npm 11 one-off was not required for a clean lockfile install.

## Performance

Local production build, synthetic `bench_large`, median of 7 samples. The first two before-change browser runs timed out on `timeout prime`; a third run completed. Those failures are retained beside the successful measurements. Dashboard First Load JS stayed 228 kB. No extra dashboard request or full-history download was added.

| Measure, `bench_large` | Phase 5B reported | Phase 5C before | Phase 5C after |
| --- | --- | --- | --- |
| Dashboard decoded response | 65,140 bytes | 65,141 bytes | 65,141 bytes |
| Warm startup, 390×844 | 144.5 ms | 151.2 ms, p95 198.7 | 138.9 ms, p95 165.8 |
| Throttled warm startup | 713.8 ms | 719.6 ms, p95 834.7 | 743.7 ms, p95 820.2 |
| Progress visual feedback | 55.7 ms | 32.0 ms, p95 86.8 | 31.0 ms, p95 32.1 |
| Throttled visual feedback | 121.2 ms | 124.2 ms, p95 161.9 | 119.7 ms, p95 130.5 |
| End-to-end add | not separately reported | 65.0 ms, p95 89.6 | 81.8 ms, p95 96.9 |
| Throttled end-to-end add | not separately reported | 377.9 ms, p95 399.7 | 493.4 ms, p95 519.4 |

Visual feedback stayed in the same range. End-to-end add rose because the UUID is now written to IndexedDB before the server call. Packed dashboard payload moved from 63,589 to 63,590 bytes with later synthetic history. Full history remained about 4.78 MB. Dedicated History optimization is still Phase 5D.

## Verification

| Gate | Result |
| --- | --- |
| `npm test` | 359 passed, 46 files. The previous 348 tests remain, plus integrity, durability, backup and date coverage |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. Dashboard 197 B / 228 kB. Profile 14.1 kB / 189 kB |
| `db:verify` | Pass. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` and fixture tests | Pass. Check 7 WARNING and check 10 UNKNOWN, expected locally |
| Synthetic backup and isolated restore | Pass. `1011-local-20261230-131120.dump.enc`, users=5, trackers=39, entries=19,008, events=291 |
| Phase 5C browser integrity | Pass. 22 checks |
| Offline PWA | Pass |
| Account recovery integration and Phase 4B browser checks | Pass. 40 recovery tests, 33 browser checks |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` | 0 vulnerabilities |
| Isolated `npm ci` | Pass with npm 10.9.9 |

## Remaining limitations

- Passing these checks does not prove every device, browser or storage quota.
- After five automatic flush failures, background retry stops. The write stays queued and Retry remains available.
- A pending write whose tracker was deleted stays queued and fails until the user retries or deletes the account.
- The server still accepts a progress write for a paused or archived tracker if a client sends that tracker ID. The sheet offers paused goals only when opened from that goal.
- Editing or deleting an entry does not rewrite earlier milestone or completion events.
- Import remains replace-not-merge. Version 1 files stay rejected.
- Callers that omit `entryDate` still fall back to the server process calendar.
- Large-account History still transfers the full account.
- Production remains on `abf9e4c`.

## Decisions requiring owner input

1. Should the server reject progress on paused or archived goals, or keep the current client-led rule?
2. After a tracker is deleted, should leftover queued writes be discarded automatically or kept for manual Retry?
3. Should entry edit and delete recompute journey milestones, or leave historical events unchanged?
4. Should restore remain replace-only, now that it waits for pending writes to sync?

## Files changed

- `components/data/data-context.tsx`
- `components/trackers/create-tracker-sheet.tsx`
- `app/app/profile/page.tsx`
- `lib/data/types.ts`, `lib/validation.ts`, `lib/validation.test.ts`
- `lib/server/actions/tracker-actions.ts`
- `lib/server/actions/backup-actions.ts`, `lib/server/actions/backup-schema.ts`, `lib/server/actions/backup-schema.test.ts`
- `lib/cache/progress-durability.test.ts`
- `lib/integrity/progress.integration.test.ts`
- `scripts/phase5c-integrity-browser.mjs`
- `public/sw.js`
- `docs/phase5c-screenshots/`
- `docs/PHASE5C_DATA_INTEGRITY_REVIEW.md`, `docs/PHASE5C_DATA_INTEGRITY_REVIEW.html`
- `docs/PROJECT_STATUS.md`, `docs/ROADMAP.md`

## Local commits

1. `04afaba` Keep progress writes durable across refresh, restore, and device dates.
2. `a4030b7` Record the Phase 5C data integrity and offline synchronization review.

Production was not pushed.

## Recommended Phase 5D scope

Dedicated History optimization: reduce the large-account History transfer, keep exact totals and offline replay, and leave Group Tasbih unimplemented. Production backup, migration, push and deployment remain unauthorized.
