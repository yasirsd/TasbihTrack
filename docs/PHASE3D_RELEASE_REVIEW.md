# 1011 Tracker · Phase 3D release review

28 December 2026 · Production release live

## Decision

Released. `origin/main` is `e1104a058d6c44fb24d48c90eedd8b9070f05021`. Vercel production deployment `8895886318` succeeded. `https://tasbih-track.vercel.app/` serves the sign-in page, protected routes redirect to `/`, `/sw.js` is `1011-v8`, and function responses use `bom1`. Rollback reference: GitHub deployment `8876924281`, SHA `17da9dd`. Check 11 remains a deferred cosmetic leftover. Production data was not modified.

## Recovery

Checkout: `C:/Users/KIRAN/Documents/GitHub/TasbihTrack` on `main`, tracking `origin/main` at `https://github.com/yasirsd/TasbihTrack.git`. Starting and current HEAD: `ba2f012965ad91da71f75285b383853e3e4e1d69`. Live `origin/main` and GitHub `main`: `17da9ddbb96e7b03a1abd957a484b7e67a461e91`. Ahead 11, behind 0. Merge base `17da9dd`. One worktree. No stash. No staged files. Inherited unstaged `tsconfig.tsbuildinfo` and nine untracked `scripts/_phase3-*` probes were preserved and not staged.

Outgoing commits after `17da9dd`:

1. `1eb9d35` Reject oversized imports before parsing items, pin local database and skip fresh session writes
2. `026f29f` Validate exact public schema constraints, index definitions and effective column grants
3. `cac7c64` Preserve date precision in synthetic backups and isolate restore drills
4. `499294a` Bootstrap public session once and reconcile login, logout and offline identity
5. `fbc26a9` Pack dashboard daily totals losslessly and support scoped tracker reads
6. `de66b58` Recover offline dashboard and writes, bound timeline rendering and load only requested detail
7. `6173b1f` Keep drafts bound to the chosen goal and reject snapshots from another account
8. `00d8093` Measure synthetic browser milestones, local SQL and offline recovery in isolated Chrome
9. `cb9bba8` Show a single offline notice with pending count and check it on reopen
10. `f08bc8d` Report empty or inaccessible optional migration history as unknown
11. `ba2f012` Record recovery, local performance evidence, release limits and handoff

HEAD reflog is linear from clone `69e3575` through `17da9dd` and those 11 commits. `origin/main` reflog still shows only the earlier pushes to `95fdb30` and `17da9dd`. `git ls-remote` confirmed GitHub `main` is still `17da9dd`. No history rewrite was found.

The isolated cluster was down because `.local/pgdata/postmaster.pid` named dead PID 2296. PostgreSQL 17.12 recovered automatically and is listening on `127.0.0.1:55432`. The development dataset was not reseeded.

## Live production, read-only

GitHub deployment `8876924281` is Production success for SHA `17da9dd`, created 27 December 2026 07:28:24Z. Rollback candidate: deployment `8875816194` for `95fdb30`.

On 28 December 2026, `https://tasbih-track.vercel.app/` returned 200 with the sign-in page. Signed-out `/app/dashboard` returned 307 to `/`. `/sw.js` and `/manifest.webmanifest` returned 200. Function responses used `x-vercel-id: bom1::bom1`. Production service worker version is `1011-v6`. Local unpushed worker version is `1011-v8`. Fluid Compute remains an owner-confirmed dashboard setting; this session did not open the Vercel dashboard.

## Schema verification

`docs/sql/verify-schema-summary.sql` is one read-only `WITH` query. SQL lint parsed it as 1 statement. Local fixture tests passed, including empty, wrong-constraint, wrong-index, PUBLIC grant, inherited privilege, missing-column and Supabase-like role cases. Local `tasbihtrack_dev` summary: checks 1–6, 8, 9 and 11 PASS; check 7 WARNING because API roles are absent; check 10 UNKNOWN because optional migration history is absent.

On 28 December 2026 the owner ran the summary in the production SQL Editor and returned only statuses:

| Check | Status |
| --- | --- |
| 1–9 structural, RLS, privilege, trigger and enum checks | PASS |
| 10 optional migration history | UNKNOWN, accepted |
| 11 avatar data-migration leftovers | FAIL, exactly one user row |

Check 11 uses the same leftover predicates as migrations 0003–0005. It is not a catalog false positive: version `3` stored as JSON number or string both compare as `'3'`, and a privilege or RLS block would have returned UNKNOWN rather than FAIL.

The leftover is deferred. Sign-in, trackers, progress entries, sessions and offline writes do not read avatar leftovers. On read, `sanitizeAvatarConfig` keeps a curated v3 avatar and otherwise returns null, and `UserAvatar` draws the BrandMark for any non-v3 config. A leftover row can therefore show a fallback mark, or a still-valid curated avatar. That is a display fallback, not a functional failure. Category diagnosis is unnecessary for this release. Migrations 0003–0005 were not reapplied, and production data was not modified.

## Backup and restore

`pg_dump` was absent. Official EnterpriseDB PostgreSQL 17.12-4 Windows x64 binaries were downloaded to `%USERPROFILE%\1011-tools`, SHA-256 `a8cc32b7b87f849fe02f53a07a08f5f3fea1941bd607d347f1454e0502806a08` matched, and the archive was extracted locally. No Windows service was installed. `pg_dump` and `pg_restore` report 17.12.

The backup utility now:

- keeps local synthetic backup as the default
- loads production host, port, database and user from gitignored `.local/production-backup.json`
- defaults `--owner-production` to the owner-verified Session pooler
- keeps the direct connection available with `--direct`
- prints the selected host, port, database and user so the owner can match them to the dashboard before connecting
- lets `pg_dump -W` read the database password from the native PostgreSQL prompt
- asks for the backup encryption passphrase only after the dump succeeds
- stores neither password nor passphrase
- refuses pipes, local hosts, transaction-pooler port 6543 and unexpected hosts
- uses `PGSSLMODE=verify-full` and `certs/supabase-ca.crt`
- does not open a preliminary Node PostgreSQL connection
- verifies the custom dump listing contains the application tables
- requires `pg_dump` custom format of schema `public`
- encrypts with AES-256-GCM and refuses overwrite
- writes production archives to `%USERPROFILE%\1011-backups` as `1011-prod-*.dump.enc`
- reports the failing stage without logging secrets

DNS on 28 December 2026 showed the configured direct host resolves to IPv6 only. Two earlier owner backup attempts against that direct host failed with `password authentication failed for user "postgres"`. Hidden input was then tightened so pasted secrets stay unchanged.

The owner independently tested the Session pooler with the official `psql` client. `SELECT 1` succeeded with host `aws-0-ap-south-1.pooler.supabase.com`, port `5432`, database `postgres`, user `postgres.cwglqbioqfpzfsnssqre`, `sslmode=verify-full` and `certs/supabase-ca.crt`. The existing database password worked. Direct IPv6 had timed out. The agent did not connect to production.

The owner then ran the Session pooler backup command. Native `psql` `SELECT 1` still succeeded with the same password, but the backup utility reported password authentication failed. The utility captured the database password in JavaScript, opened a Node `pg` connection first, and only then started `pg_dump` with `PGPASSWORD` and `--no-password`. The sanitized error hid which of those steps failed. Because identity output never appeared, the failing operation was the preliminary Node connection, before `pg_dump` ran. Native `psql` never used that JavaScript capture or Node login path.

The production path now leaves database authentication to `pg_dump -W`. The password is not read by JavaScript, not placed in `PGPASSWORD`, and not passed on the command line. TLS remains `verify-full` with the Supabase CA. Session pooler port 5432 keeps one backend for the dump session, which `pg_dump` needs for a consistent snapshot. Transaction-pooler port 6543 is refused. Production `pg_dump` itself was not executed by the agent.

A local native-console test used a disposable role and a special-character password. Wrong password was rejected. `pg_dump -W` then authenticated and wrote a custom dump whose listing contained the application tables. The disposable role and database were dropped.

Restore verification decrypts into a disposable `tasbihtrack_restore_*` database, never `tasbihtrack_dev` or production, then checks schema summary, aggregate counts and foreign-key orphans. Check 11 leftover FAIL is reported and deferred; structural FAIL results still block restore verification.

Synthetic drill on 28 December 2026:

- `npm run db:backup -- --test` produced a `pg_dump-custom` archive
- integrity PASS
- isolated restore PASS: users=3, trackers=38, entries=18265, events=289
- `tasbihtrack_dev` summary still matched the earlier local result
- after the simplified production command, 280 tests passed and the synthetic dump/restore drill passed again
- after the Session pooler default, 285 tests passed
- after the native `pg_dump -W` change, 288 tests passed
- native console test: wrong password rejected; special-character password accepted; dump listing PASS
- synthetic `pg_dump-custom` archive integrity PASS and isolated restore PASS: users=3, trackers=38, entries=18265, events=289
- non-interactive `--owner-production` printed the Session pooler host, port 5432 and pooler user, then refused native password entry without connecting
- after the restore-authentication investigation, 291 tests passed; synthetic `pg_dump-custom` backup and isolated restore passed again: users=3, trackers=38, entries=18265, events=289
- interactive Windows console confirmation accepted a matching passphrase with spaces and special characters, and rejected a mismatched second entry
- a wrong restore passphrase now reports `Stage: archive authentication` and exits without a synchronous termination notice

The owner completed the production backup privately on 28 December 2026:

- Archive: `1011-prod-20261228-104808.dump.enc`
- Method: `pg_dump-custom`
- Database identity verification: PASS
- Encryption: SUCCESS
- Archive integrity: VERIFIED

The archive is in `%USERPROFILE%\1011-backups`. The agent did not open, decrypt, restore, overwrite or delete it.

The owner then ran independent restore verification. The command opened that archive and failed with `Unsupported state or unable to authenticate data`, followed by a synchronous termination notice. Backup and restore both use the same `readHidden` helper and the same AES-256-GCM writer/reader. A wrong passphrase produces exactly that Node authentication error. Restore previously called `process.exit(1)` after hidden input, which produced the termination notice.

A synthetic interactive Windows console workflow then succeeded: `pg_dump -W`, hidden passphrase entry with spaces and special characters, encryption, integrity verification, and isolated restore. A one-character passphrase mismatch reproduced the owner's authentication error. The original passphrase cannot be confirmed without asking for it, so the first archive is retained and a fresh backup is required.

The production backup command now asks for the passphrase twice, refuses a mismatch, and immediately restores the new archive into a disposable local database. Restore authentication failures now report `Stage: archive authentication` and exit without `process.exit()`.

On 28 December 2026 at 11:11 the owner ran a production backup command and received a local archive, `1011-local-20261228-111113.dump.enc`. PowerShell history recorded the flag as `--owner-production\`. The utility required an exact `--owner-production` match. Any other value fell through to the local backup path, so the command printed no production host, asked for no database password, and wrote a local archive. npm also swallows `--owner-production` when the `--` separator is omitted and sets `npm_config_owner_production=true`.

The utility now prints the backup mode, treats a swallowed npm production flag as production mode, and refuses a malformed production flag instead of writing a local archive. The dedicated command `npm.cmd run db:backup:production` does not depend on argument forwarding. Non-interactive tests reached the Session pooler banner and then stopped at the terminal check. An interactive console test reached the PostgreSQL password prompt and was stopped before any password was entered. Existing archives were preserved.

The owner then completed the fresh production backup privately:

- Backup mode: production
- Project: tasbihtrack-db
- Archive: `1011-prod-20261228-111707.dump.enc`
- Database identity verification: PASS
- Encrypted production backup: SUCCESS
- Archive integrity: PASS
- Isolated restoration test: PASS
- Restored aggregate counts: users=8, trackers=36, entries=520, events=170
- Disposable restoration database dropped
- Development database not modified

The agent did not open, decrypt, restore, overwrite or delete any production archive.

## Quality gates, 28 December 2026

| Gate | Result |
| --- | --- |
| `npm test` | 296 passed |
| Typecheck `--incremental false` | Pass |
| Lint | Pass, with the existing Next lint deprecation notice |
| SQL lint | Pass; summary SQL and leftover diagnosis SQL are 1 statement each |
| Avatar verification | Pass |
| Production build | Pass |
| `npm audit --omit=dev` | 1 high: Zod `<4.6.6` |
| `npm audit` | 17 findings: 9 moderate, 3 high, 5 critical |
| `db:verify` | Checks 1–12, 14 and 15 PASS; 13 UNKNOWN |
| `db:verify:summary` | 9 PASS, 1 WARNING, 1 UNKNOWN |
| `db:verify:summary:test` | Pass |
| Synthetic backup and isolated restore | PASS: users=3, trackers=38, entries=18265, events=289 |
| `npm run benchmark` | Pass |
| `phase3-payload-breakdown.mjs` | Pass |
| `phase3-browser-perf.mjs` | First run timed out waiting for add-progress save confirmation; retry PASS |
| `phase3-offline-pwa.mjs` | PASS |

Known non-blocking limitations remain: large-account History still transfers about 4.28 MB, throttled interaction feedback exceeds 100 ms, physical installed-device checks are pending, and the Zod advisory remains.

## Production verification

- Published commit: `e1104a058d6c44fb24d48c90eedd8b9070f05021`
- GitHub production deployment: `8895886318`, success, 28 December 2026 05:58:41Z
- Production URL: `https://tasbih-track.vercel.app/`
- Function region: `x-vercel-id` `bom1::bom1`
- `/` returned 200 with the sign-in form
- Signed-out `/app`, `/app/dashboard`, `/app/history`, `/app/profile`, `/app/insights` and a tracker URL returned 307 to `/`
- `/sw.js` returned 200 with `1011-v8`
- `/manifest.webmanifest` returned 200
- Rollback deployment: `8876924281`, SHA `17da9ddbb96e7b03a1abd957a484b7e67a461e91`

Phase 4 starts with owner review of the forgot-password recovery design. No Phase 4 implementation is authorized by this release.
