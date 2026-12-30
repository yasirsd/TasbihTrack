# 1011 Tracker · Phase 4B release preflight

30 December 2026 · Final local release preflight · Synthetic accounts only

## Decision

**Locally ready. Production remains stopped pending owner authorization.** The offline password-reset scenario, authenticator replacement checks, migration rehearsal and release gates passed on the isolated local database and a local production build. A later owner review required one migration safety correction, recorded below. No production database access, production backup, migration, owner provisioning, Vercel change, push or deployment was performed.

The owner-operated steps are in the [production migration guide](PHASE4B_PRODUCTION_MIGRATION_GUIDE.md).

## Offline password-reset verification

`node scripts/phase4b-offline-reset.mjs` drives headless Chrome at 390×844 against a local `next start` build and the isolated PostgreSQL 17 cluster. User A is synthetic `recuser`, user B is `bench_small`, and the owner is `recowner`. The reset and owner steps run in separate browser contexts through the normal application screens. The final run passed all 33 checks.

| Step | Result |
| --- | --- |
| Sign in as A and record an online +13 | Saved |
| Go offline and record +37 | One queued write owned by A; dashboard shows Offline · 1 pending |
| Reset A's password from another context | Forgot password, owner issuance and Reset Password succeeded |
| Previous session | No sessions remain for A; the old cookie is sent back to sign-in |
| Reconnect the original device | A is signed out and the queued write keeps its original UUID with zero failed attempts |
| Sign in as B on that device | A's goal, history and pending notice are absent; A's cached snapshot is gone |
| Sync under B | B sends no request for A's write; a replayed request from B's session is rejected |
| Sign in as A with the new password | Old password rejected; one flush request stores the write once under A |
| Duplicate replay of the same UUID | Accepted without creating another row |
| Final totals and history | 1 entry / 11 before, 3 entries / 61 after; dashboard and History match |

The first run found that A's cached dashboard snapshot stayed in IndexedDB after the session was revoked. B's screens did not show it. Session checks and sign-in now remove cached snapshots for inactive accounts and leave the offline write queue untouched. The service worker version is now `1011-v9`.

The scenario removes only the synthetic rows it created. Two harness assertions were corrected during development: progress amounts are returned as strings, and the baseline amount matched an existing entry.

![Offline pending progress](phase4b-screenshots/offline-pending-390.png)
![History after the pending progress synced](phase4b-screenshots/history-after-sync-390.png)
![Replacement warning at 320 px](phase4b-screenshots/replacement-warning-320.png)

## Authenticator replacement verification

The review confirmed four issues: pending replacement never expired, any owner session could resume it with only the password, revoking a session left it usable, and the screen did not warn that the emergency code stays used. These are fixed without a new migration. The pending secret is now encrypted together with the session that started it.

| Check | Result |
| --- | --- |
| Bounded expiry | 15 minutes from start; expired state is discarded |
| Unrelated session | Cannot resume or confirm; sees only an option to cancel |
| Cancellation | Clears pending state; the used emergency code stays used |
| Original authenticator | Still works until replacement is confirmed |
| Previous emergency codes | Rejected after successful replacement |
| Concurrent attempts | One start wins and uses one code; one confirmation wins; a cancel race stays consistent |
| Session revocation or expiry | Pending authorization is discarded |
| Warning | Shown before Start replacement and during setup |

`lib/recovery/mfa-replacement.integration.test.ts` adds 13 tests. The browser scenario also checks the warning, the other-session notice, resume, cancellation and confirmation.

## Migration preflight

The sequence is `0006_account_recovery.sql` followed by `0007_owner_mfa_replacement.sql`. `node scripts/verify-recovery-migration.mjs` rehearsed it on a disposable database. `0007` before `0006` is refused. The read-only `docs/sql/verify-recovery-migration.sql` reports `READY_FOR_MIGRATION` before and `MIGRATION_VERIFIED` after.

## Recovery sequence privilege correction

Owner review found that `0006` revoked privileges on every sequence in schema `public`. That scope was wider than the recovery tables.

`0006` now resolves the sequence owned by `public.recovery_rate_events.id` with `pg_get_serial_sequence` and revokes privileges on that sequence only. It revokes from `PUBLIC`, and from `anon` and `authenticated` when those roles exist. Unrelated sequences keep their grants. The database owner can still insert recovery rate-limit events.

| Check | Result |
| --- | --- |
| Pre-migration stage | `READY_FOR_MIGRATION`. Sequence ownership 0 |
| `0007` before `0006` | Refused |
| After `0006` and `0007` | `MIGRATION_VERIFIED`. 6 tables, 42 columns, 19 constraints, 18 indexes, 2 triggers, 2 replacement columns |
| Recovery sequence | Owned by `recovery_rate_events.id`. `anon`, `authenticated` and `PUBLIC` have no effective privileges |
| Unrelated sequence and `login_attempts` sequence | Existing grants unchanged after `0006`, `0007` and reapplication |
| Database owner insert | Recovery rate-limit insert succeeded |
| Core aggregates | Unchanged |
| Reapplication | Safe |
| Backup and restore | Pre-0006 restore 6 tables. Post-0007 restore 12 tables |

## Release reconciliation

| Item | Status |
| --- | --- |
| Local HEAD before this correction report | `a43d4fa` on `main` |
| `origin/main` and GitHub `main` | `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` |
| Working tree | Only the inherited `tsconfig.tsbuildinfo` change and eleven untracked scratch files remain |
| Staged files | None |
| Sensitive files | None found in the outgoing commits or tracked paths |
| Production backup readiness | `npm.cmd run db:backup:production` and PostgreSQL 17.12 tools are available. The last verified production archive is `1011-prod-20261228-111707.dump.enc`. A fresh backup is required before migration |
| Isolated restore readiness | Disposable `tasbihtrack_restore_*` databases on the local cluster; pre-0006 and post-0007 restores pass |
| Rollback reference | Commit `abf9e4c6abc906b64a3c33ae216a6b3a6699005f`, GitHub production deployment `8895923588` |

Commits awaiting push, oldest first:

1. `b859ab3` Add additive account recovery schema and local verification.
2. `190293d` Implement owner-assisted recovery, MFA, and persistent rate limits.
3. `1a436a3` Add mobile recovery screens and owner Account Management.
4. `c36dd77` Record the Phase 4 recovery review, screenshots, and local handoff.
5. `57a351e` Record the Phase 4 review commit in the recovery handoff.
6. `5756932` Add owner authenticator replacement and recovery security coverage.
7. `8f0001a` Refine Account Management and public recovery screens.
8. `45b9664` Allow encrypted backups before and after the recovery schema.
9. `89a4391` Record the Phase 4A recovery review and masked screenshots.
10. `9739837` Bind pending authenticator replacement to its session and expire it.
11. `0e53cac` Clear stale account snapshots after session revocation and verify offline reset.
12. `a43d4fa` Record the Phase 4B release preflight and production migration guide.

The sequence privilege correction follows in one further local commit.

## Final gates

| Gate | Result |
| --- | --- |
| `npm test` | 338 passed, 42 files |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. Profile 14.1 kB / 189 kB |
| `db:verify` | Pass. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` and fixture tests | Pass. Check 7 WARNING and check 10 UNKNOWN, expected locally |
| Synthetic backup and isolated restore | Pass. `1011-local-20261230-111708.dump.enc`, users=5, trackers=39, entries=18470, events=290 |
| Recovery migration rehearsal | Pass, including sequence ownership, privilege and unrelated-grant checks |
| Benchmark, payload breakdown, offline PWA | Pass |
| Browser performance | Pass |
| `npm audit --omit=dev` | 1 high Zod advisory, unchanged |
| `npm audit` | 17 findings: 9 moderate, 3 high, 5 critical, unchanged |

Local production build, median of 3 samples for synthetic `bench_large`.

| Measure | Phase 4A | Phase 4B |
| --- | --- | --- |
| Dashboard decoded response | 65,116 bytes | 65,104 bytes |
| Warm startup, 390×844 | 146 ms | 146 ms |
| Throttled warm startup | 693 ms | 658 ms |
| Progress visual feedback | 55 ms | 56 ms |
| Throttled visual feedback | 117 ms | 116 ms |

An earlier performance run timed out while priming the throttled large-account dashboard. Snapshot cleanup was then moved off the startup path, and the final run passed.

## Limitations

- All verification is local and synthetic. Production schema state was last observed during the Phase 3D release.
- Offline mode was emulated in headless Chrome. Installed-device certification remains outstanding.
- Pending offline writes remain stored on a shared device until their owner signs in again. Other accounts cannot see or sync them through the application.
- The Zod advisory, the 6-character password minimum and the deferred production avatar leftover remain.

## First owner-operated production step

After separate authorization, the owner runs `npm.cmd run db:backup:production` from the repository root with the local PostgreSQL cluster running, and confirms a new `1011-prod-*.dump.enc` archive with passing integrity and isolated restoration.
