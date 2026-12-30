# 1011 Tracker · Phase 5C.1 integrity refinements

30 December 2026 · Local development only · Synthetic accounts only

## Decision

**Phase 5C.1 is complete locally. Production remains unchanged.** The four outstanding Phase 5C product decisions are implemented: paused and archived progress rules, recoverable unsynced writes after a confirmed tracker deletion, correction-driven milestone and completion recalculation, and a replace-only restore preview with pending-write safeguards. No production database access, production backup, production migration, owner provisioning, Vercel change, push or deployment was performed.

Start with this review, the [standalone HTML](PHASE5C1_INTEGRITY_REFINEMENTS.html), [Phase 5C review](PHASE5C_DATA_INTEGRITY_REVIEW.md), [roadmap](ROADMAP.md) and [engineering guide](../AGENTS.md).

## Executive summary

PostgreSQL remains the authoritative store. IndexedDB still holds a credential-free dashboard snapshot and a per-user write queue. A contribution keeps its client UUID across retries, recovery moves and lost acknowledgements. Lifecycle rejections are returned as values so a production server action can classify a confirmed deletion or archive without relying on a digested error message.

Paused goals accept intentional progress from tracker details and stay paused. Archived goals reject new progress until restored, and a write recorded offline before archival stays queued. A confirmed deletion stops automatic retry, keeps the contribution for the original account, and offers Move or Discard. Editing or deleting an entry recomputes totals, supersedes invalidated milestones, and reopens a goal that had completed only because the target was reached. Restore remains replace-only and now shows a comparison of the current account and the selected backup before confirmation.

Additive migration `0008_progress_lifecycle.sql` records `progress_corrected` events and makes milestone uniqueness cycle-aware so a genuine later completion can be stored. Released migrations 0001–0007 were left unchanged.

## Baseline

| Item | Value |
| --- | --- |
| Local HEAD at start | `85a0519` on `main` |
| `origin/main` | `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` |
| Tests at start | 359 passing |
| Service worker at start | `1011-v10` |
| Production | Unchanged at `abf9e4c` |
| Working tree leftovers preserved | `tsconfig.tsbuildinfo`, Phase 4B screenshot, inherited scratch scripts |
| Aggregate counts at start | users=5, trackers=39, entries=19,182, events=293 |

## Approved decision implementation matrix

| Decision | Implementation | Result |
| --- | --- | --- |
| Active goals | Normal progress remains available from the dashboard and tracker details | Pass |
| Paused goals | Intentional progress from tracker details; the goal stays paused; completion still follows the existing active-only rule | Pass. Browser recorded +15 and left the goal paused |
| Archived goals | Client hides Add Progress and explains restore; server rejects new writes; earlier offline writes stay queued as blocked | Pass |
| Completed goals | Existing completion behaviour remains, except a correction below target reopens the goal | Pass. 90 / 100, 90% after removing +10 |
| Deleted tracker with unsynced progress | Confirmed `Tracker not found` marks the write unresolved, stops automatic retry, and shows recovery for the original account | Pass. Two contributions, 540 recitations |
| Move to another goal | Same-account eligible goals, original date and amount, explicit confirmation, UUID replay | Pass. Concurrent tabs stored one +33 row |
| Discard | Explicit confirmation removes only the selected queued contribution | Pass. Cancel kept the write; confirm removed +40 only |
| Milestone and completion corrections | Transactional recompute, superseded historical milestones, `progress_corrected` events, cycle-aware later completion | Pass |
| Restore safeguards | Comparison preview, export, cancel, destructive confirm, pending-write block, advisory lock and tracker row locks | Pass |

## Data lifecycle

```mermaid
flowchart TD
  add[Add Progress] --> uuid[Stable UUID in IndexedDB]
  uuid --> status{Tracker status}
  status -->|active or paused or completed| server[Locked insert]
  status -->|archived| reject[Reject and keep queued write]
  server --> ack[Dequeue after acknowledgement]
  ack --> totals[Authoritative totals]
  offline[Offline write] --> later{Status at sync}
  later -->|still open| server
  later -->|archived| blockedA[Keep blocked until restore]
  later -->|deleted| recover[Unsynced progress recovery]
  recover --> move[Move with same UUID]
  recover --> discard[Discard selected write]
  edit[Edit or delete entry] --> recompute[Recompute total and milestones]
  recompute --> reopen{Completed and below target?}
  reopen -->|yes| active[Reopen to active]
  reopen -->|no| keep[Keep lifecycle state]
  restore[Restore backup] --> preview[Compare current and backup]
  preview --> pending{Pending writes?}
  pending -->|yes| stop[Block restore]
  pending -->|no| replace[Replace trackers and entries in one transaction]
```

Active, paused and completed goals accept new progress. Paused progress does not resume the goal. Archived progress is refused with “This goal is archived. Restore it before adding progress.” A write already recorded offline is kept if the goal is archived or deleted before synchronization. Network errors, expired sessions and authorization failures stay ordinary retries.

When a tracker is deleted, queued contributions for that goal are marked unresolved. The notice uses the actual remaining amount. Recovery is visible only to the original account. The original queued write is removed only after the destination insert is acknowledged. Discard never clears unrelated queue items. Local delete warns when that goal still has unsynced contributions.

A correction writes `progress_corrected` with the previous and new totals. Invalidated milestones stay in the journey as previously reached. A later genuine completion records a new milestone cycle. Replay of the same UUID returns `newMilestones=[]` and does not celebrate again. Archived goals are not unarchived by a correction. Intentional over-target contributions stay recorded.

## Regression results

Local production build `tlOCHMaPpPzygjJtcSG4-`, Chrome headless, timezone Asia/Kolkata, disposable `p5c1*` accounts.

| Scenario | Result |
| --- | --- |
| Paused tracker progress | Pass. Status stayed paused, total 15 |
| Archived tracker rejection | Pass. Add Progress hidden; restore explanation shown |
| Offline progress followed by archival | Pass. Write kept blocked; no server row |
| Offline progress followed by deletion | Pass. Two unresolved contributions kept |
| Multiple unresolved contributions | Pass. 500 and 40 remained separately |
| Move a contribution to another goal | Pass. Original date and amount preserved |
| Recovery interrupted by refresh | Pass |
| Concurrent recovery attempts | Pass. One destination row |
| Lost server acknowledgement during recovery | Pass. Replay stored the same UUID once |
| Discard confirmation and cancellation | Pass |
| Account switching during recovery | Pass. The other account saw no recovery notice |
| Completed goal reopening after correction | Pass. 90 / 100, status active |
| Legitimate recompletion | Pass |
| Duplicate celebration prevention | Pass. Replay did not add a completion event |
| Restore preview accuracy | Pass. Current 5 goals / 6 entries / 669 recitations; backup 1 / 1 / 4 |
| Restore cancellation | Pass |
| Export before restore | Pass |
| Restore blocked by pending writes | Pass. Confirm Restore disabled |
| Small-screen and dark mode | Pass. 320, 360, 390 and 430 px checked |

Unit and integration coverage also includes paused status, archived rejection, correction reopen, later milestone cycle, over-target retention, concurrent add/delete locking, UUID move replay, restore rollback, pending-write classification, and on-demand recovery loading.

## Screenshots

Synthetic accounts only.

![Paused goal progress](phase5c1-screenshots/paused-progress-390.png)
![Archived goal restriction](phase5c1-screenshots/archived-restriction-390.png)
![Unsynced progress recovery](phase5c1-screenshots/unsynced-recovery-390.png)
![Move to another goal](phase5c1-screenshots/move-progress-390.png)
![Discard confirmation](phase5c1-screenshots/discard-confirmation-390.png)
![Corrected completion state](phase5c1-screenshots/corrected-completion-390.png)
![Backup comparison preview](phase5c1-screenshots/backup-comparison-390.png)
![Restore warning](phase5c1-screenshots/restore-warning-390.png)
![Restore blocked by pending progress](phase5c1-screenshots/restore-blocked-390.png)
![Dark mode](phase5c1-screenshots/dark-mode-390.png)
![Small screen 320](phase5c1-screenshots/small-screen-320.png)
![Small screen 360](phase5c1-screenshots/small-screen-360.png)
![Small screen 430](phase5c1-screenshots/small-screen-430.png)

## Aggregate counts

| Point | Users | Trackers | Entries | Events |
| --- | --- | --- | --- | --- |
| Phase 5C.1 start | 5 | 39 | 19,182 | 293 |
| After synthetic restore check | 5 | 39 | 19,182 | 293 |
| After after-change performance, PWA and final browser suite | 5 | 39 | 19,269 | 293 |

Disposable `p5c1*` accounts were removed after the probes. Bench fixtures were not reseeded. `tasbihtrack_dev` was not reset. Isolated restore used a disposable database and left `tasbihtrack_dev` unchanged.

## Performance

Local production build, synthetic `bench_large`, median of 7 samples. Dashboard startup still uses 3 compact queries and does not download full history. Recovery, restore preview, flush classification and delete warnings load only when needed. IndexedDB durability before network submission is unchanged.

| Measure, `bench_large` | Phase 5C reported | Phase 5C.1 before | Phase 5C.1 after |
| --- | --- | --- | --- |
| Dashboard decoded response | 65,141 bytes | 65,141 bytes | 65,141 bytes |
| Dashboard First Load JS | 228 kB | 228 kB | 229 kB |
| Warm startup, 390×844 | 138.9 ms | 143.7 ms, p95 175.8 | 149.6 ms, p95 162.5 |
| Progress visual feedback | 31.0 ms | 30.8 ms, p95 33.1 | 30.0 ms, p95 40.5 |
| Throttled visual feedback | 119.7 ms | 111.6 ms, p95 129.9 | 110.7 ms, p95 142.2 |
| End-to-end add | 81.8 ms | 85.8 ms, p95 92.0 | 89.7 ms, p95 95.1 |
| Throttled warm startup | 743.7 ms | 661.3 ms, p95 718.2 | 678.2 ms, p95 723.0 |
| Throttled end-to-end add | 493.4 ms | 446.4 ms, p95 512.4 | 453.3 ms, p95 478.4 |

Packed dashboard payload remained 63,590 bytes. Full history is about 4.80 MB after later synthetic entries. Dashboard First Load JS is 229 kB because Next.js rounds 228,500 bytes and above to 229 kB; the measured dashboard gzip total is 253,896 bytes. The before-change PWA check observed service worker `1011-v11` because the worker version was bumped while that earlier measurement was still running; the before-change JavaScript build remained the Phase 5C production build. Dedicated History optimization remains Phase 5D.

## Verification

| Gate | Result |
| --- | --- |
| `npm test` | 379 passed, 50 files. The previous 359 tests remain |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. Dashboard 197 B / 229 kB. Profile 14.5 kB / 190 kB |
| `db:verify` | Pass. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` and fixture tests | Pass. Check 7 WARNING and check 10 UNKNOWN, expected locally |
| Recovery migration rehearsal | Pass, including additive 0008 |
| Synthetic backup and isolated restore | Pass. `1011-local-20261230-144414.dump.enc`, users=5, trackers=39, entries=19,182, events=293 |
| Phase 5C.1 browser integrity | Pass. 21 checks |
| Offline PWA | Pass. Service worker `1011-v11` |
| Account recovery integration and Phase 4B browser checks | Pass. 40 recovery tests, 33 browser checks |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` | 0 vulnerabilities |

## Remaining limitations

- Passing these checks does not prove every device, browser or storage quota.
- After five automatic flush failures, background retry stops. The write stays queued and Retry remains available.
- Restore can detect unsynced writes on this device only. Other devices may still hold unsynced progress.
- IndexedDB can be evicted if the browser declines persistent storage. Clearing site data removes unsynced writes.
- A paused goal that reaches its target stays paused under the existing completion rule.
- Dashboard First Load JS is 229 kB against the Phase 5C 228 kB report.
- Large-account History still transfers the full account.
- Production remains on `abf9e4c`. Migration 0008 has been applied only on the local cluster.

## Files changed

- `supabase/migrations/0008_progress_lifecycle.sql`
- `lib/server/progress-lifecycle.ts`, `lib/server/actions/entry-actions.ts`, `lib/server/actions/backup-actions.ts`
- `lib/progress/status.ts`, `lib/progress/status.test.ts`
- `lib/cache/local-cache.ts`, `lib/cache/pending-blocks.ts`, `lib/cache/flush-pending.ts`, `lib/cache/delete-warning.ts`
- `lib/data/types.ts`, `lib/validation.ts`, `lib/data/journey-types.ts`, `lib/data/cloud/cloud-repositories.ts`, `lib/data/cloud/recover-queued-write.ts`
- `components/data/data-context.tsx`, `components/progress/add-progress-sheet.tsx`, `components/progress/unsynced-recovery.tsx`
- `components/app/app-shell.tsx`, `components/pwa/sync-indicator.tsx`, `components/dashboard/tracker-card.tsx`, `components/tracker/journey-view.tsx`
- `app/app/tracker/[id]/page.tsx`, `app/app/profile/page.tsx`
- `lib/cache/lifecycle-durability.test.ts`, `lib/cache/pending-blocks.test.ts`, `lib/integrity/lifecycle.integration.test.ts`
- `components/progress/add-progress-sheet.test.tsx`
- `scripts/phase5c1-integrity-browser.mjs`, `scripts/verify-recovery-migration.mjs`
- `docs/sql/verify-schema-summary.sql`, `package.json`, `public/sw.js`, `AGENTS.md`
- `docs/phase5c1-screenshots/`
- `docs/PHASE5C1_INTEGRITY_REFINEMENTS.md`, `docs/PHASE5C1_INTEGRITY_REFINEMENTS.html`
- `docs/PROJECT_STATUS.md`, `docs/ROADMAP.md`

## Local commits

1. `927504f` Keep paused, archived, deleted, and corrected progress recoverable.
2. `bf588a4` Record the Phase 5C.1 integrity refinements review.

Production was not pushed.

## Recommended Phase 5D starting point

Dedicated History optimization: reduce the large-account History transfer, keep exact totals and offline replay, and leave Group Tasbih unimplemented. Production backup, migration 0008 on the live database, push and deployment remain unauthorized.
