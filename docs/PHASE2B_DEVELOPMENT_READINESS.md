# 1011 Tracker — Phase 2B Development Readiness

**Project:** 1011 Tracker (formerly TasbihTrack)  
**Phase:** 2B continuation — remaining development-readiness work  
**Date:** 27 December 2026  
**Branch:** `main`  
**Production URL:** https://tasbih-track.vercel.app  

This continuation preserves all accounts, trackers, and Dhikr history. No production database was queried. No production dump was taken. No push or deploy was performed. `vercel.json` remains the local Mumbai `bom1` pin.

Phase 2B is **not** declared complete. Owner production actions and later approved deploys remain outstanding.

---

## A. Original Phase 2B requirement reconciliation

The original Phase 2B prompt in this program was the owner environment confirmation, plus the instruction to continue previously authorized independent development, security, and validation tasks. The earlier confirmation pass completed the dashboard facts, local region pin, backup design, and read-only SQL. This continuation completed the remaining independent work.

### A.1 Completed

| Requirement | Evidence |
| --- | --- |
| Confirm Supabase Free / Mumbai / no backups | Owner dashboard, recorded in `docs/PHASE2B_ENVIRONMENT.md` |
| Confirm Vercel Hobby / Fluid / GitHub / `iad1` | Owner dashboard, same report |
| Prepare local `bom1` pin | `vercel.json` commit `ef4cd56` |
| Design zero-cost backup strategy | Phase 2B environment report |
| Prepare read-only schema SQL | `docs/sql/verify-schema-readonly.sql` |
| Compatible Next.js security patch | `15.5.23` → `15.5.31`, commit `4e9fcd0` |
| Compatible Sharp security patch | `0.35.3` → `0.35.6`, commit `7237196` |
| Compatible transitive patches | `source-map-js@1.3.0`, `postcss-selector-parser@6.1.6`, `semver@6.3.2` / `7.8.6`, commit `196f812` |
| Zod 3 compatible mitigation | Array caps on backup/migration payloads, commit `6b0faa1` |
| Isolated Windows PostgreSQL | Project-local `embedded-postgres@17.12.0-beta.19`, genuine PostgreSQL 17.12 |
| Owner utilities | `db:verify`, `db:backup`, `db:backup:verify`, `db:dev`, `db:seed`, `benchmark` |
| Synthetic small/medium/large datasets | Seeded and used locally |
| Local calculation and isolated-DB benchmarks | Measured; see section F |
| Auth/performance design correction | Section H; `cache()` is per-request only |
| Group Tasbih compatibility notes | Section I; not implemented |
| Release-safety scan | No live credentials in tracked docs or staged files |
| Quality gates | Section K |

### A.2 Partially completed

| Requirement | Status |
| --- | --- |
| Owner-operated production backup | Utility exists. This phase tested it only on synthetic local data. `pg_dump` is not installed on this machine, so the verified path was the COPY fallback. |
| Authenticated performance baseline | Local isolated measurements exist. Production authenticated timings were not taken. Browser login and dashboard/history were exercised locally; tool overhead made those click timings unsuitable as TTI numbers. |
| Production schema verification | SQL and `npm run db:verify` exist. Production SQL was not executed. Local isolated verification passed. |
| Mumbai region alignment | Local pin is ready. Live production functions were last measured in `iad1`. |

### A.3 Missing / still open

| Item | Why it remains open |
| --- | --- |
| Owner run of production read-only SQL | Needs Supabase SQL Editor access |
| First encrypted production dump | Owner action; agent must not dump production |
| Production restore drill | Needs the private dump and an isolated restore target |
| Push/deploy of `bom1` | Needs owner approval; pushing `main` may auto-deploy |
| Auth performance implementation | Explicitly deferred; design only |
| Group Tasbih | Explicitly deferred; design only |
| Zod 4 upgrade | Major version; documented, not applied |

### A.4 Genuine external blockers

These need the owner or a later approval. They were not used as an excuse to skip independent work.

1. Production schema results from `docs/sql/verify-schema-readonly.sql`.
2. First encrypted production dump, stored outside this repository.
3. Confirmation of Vercel Git auto-deploy before any push.
4. Approval to push/deploy the local `bom1` pin after a dump exists.
5. Optional install of PostgreSQL command-line tools if the owner wants `pg_dump` instead of the COPY fallback.

Independent work that did **not** need production credentials is done: dependency patches, isolated database, owner utilities, synthetic data, local benchmarks, and design documents.

---

## B. Security remediation evidence

No `npm audit fix` or `npm audit fix --force` was used.

### B.1 Before

Production audit (`npm audit --omit=dev`) at continuation start: **6 findings** — 1 critical, 3 high, 2 moderate.

| Package | Installed | Severity |
| --- | --- | --- |
| `next` | 15.5.23 | critical |
| `sharp` | 0.35.3 | high |
| `zod` | 3.25.76 | high |
| `source-map-js` | 1.2.1 | high |
| `postcss-selector-parser` | 6.1.4 | moderate |
| `semver` | 7.8.5 / 6.3.1 | moderate |

Full audit: **22 findings**.

### B.2 Official advisories and compatibility

| Package | Advisory | Compatible fix applied |
| --- | --- | --- |
| Next.js | December 2026 Maintenance LTS release; patched in `15.5.31` | Yes. `next` and `eslint-config-next` pinned to `15.5.31`. |
| Sharp | GHSA-rgj7-g3m4-5g8c fixed in `>=0.35.4`; GHSA-wq5f-xc86-pv6w fixed in `>=0.35.5` | Yes. Direct dependency and override set to `0.35.6`. |
| source-map-js | GHSA-68fv-2mgg-jv7q fixed in `1.2.2` | Yes. Override `1.3.0`, current 1.x. |
| postcss-selector-parser | GHSA-rj75-hqrm-r3gf and GHSA-67xj-gfww-g738; 6.x fix is `6.1.6` | Yes. Stayed on 6.x. Did not jump to 7.x. |
| semver | GHSA-rfgr-cjwv-66j6; fixes `6.3.2` and `7.8.6` | Yes. Separate overrides so ESLint’s 6.x line was not forced onto 7.x. |
| Zod | GHSA-mrhx-c7xc-m3w5; 3.x has **no fix**. Patched line is `>=4.6.6`. | No major upgrade. Compatible mitigation: `.max()` on backup and migration arrays. |

### B.3 After

Production audit: **1 high finding** — `zod <4.6.6`.

Full audit: **17 findings** (9 moderate, 3 high, 5 critical). Remaining items are development tooling: Vitest/Vite/esbuild, happy-dom, tinypool, ESLint stack, `cross-spawn`, `js-yaml`, `brace-expansion`, `minimatch`, plus Zod.

### B.4 Zod 4 compatibility impact

A Zod 3 → 4 upgrade is a major change. This app uses Zod 3 APIs in `lib/validation.ts`, auth schemas, backup schema, and local migration payloads, including `.nullish()`, custom error maps, and `.safeParse()`. Zod 4 changes defaults, error formatting, and some schema helpers. That upgrade needs its own compatibility pass, full tests, and owner approval. It was not applied here.

Until then, oversized backup/migration arrays fail at the length cap before per-item parsing. Caps: 1,000 trackers and 100,000 entries.

---

## C. Isolated development database

### C.1 Evaluation

| Option | Result |
| --- | --- |
| Docker / WSL Postgres | Unavailable. No Docker, no WSL distro. |
| Global PostgreSQL service | Rejected. Owner asked for no global services without approval. |
| Second Supabase project | Extra cloud resource; not required for local work. |
| `embedded-postgres` | Selected. Project-local, Windows x64 supported, genuine PostgreSQL binaries from zonky, zero extra subscription. |

Pinned `embedded-postgres@17.12.0-beta.19` (PostgreSQL 17.12). The npm package uses beta wrapper versions; the server itself is a normal PostgreSQL 17.12 build.

This machine started the cluster, created UTF8 database `tasbihtrack_dev`, applied migrations `0001`–`0005`, and stored Arabic text correctly.

The Windows binary bundle does **not** include `pg_dump`. Backup therefore supports `pg_dump` when present and otherwise uses a COPY/INSERT fallback.

### C.2 Safeguards

- Data directory: `.local/pgdata` (gitignored).
- Secrets: `.local/dev-db.json` and `.env.development.local` (gitignored).
- Listen address: `127.0.0.1:55432` only.
- Database name must be `tasbihtrack_dev`.
- Local non-TLS is allowed only with `TASBIHTRACK_LOCAL_DB=1` and that local URL.
- A Supabase URL with the local flag is refused. There is no production fallback.
- Production TLS via the Supabase CA is unchanged.
- Seed uses synthetic users `bench_small`, `bench_medium`, `bench_large` only.

### C.3 Owner commands

```text
npm run db:dev
npm run db:seed
npm run db:verify
npm run db:dev:stop
```

`npm run db:dev` writes `.env.development.local` for `npm run dev`. Do not copy that file into production or chat.

---

## D. Owner utilities, backup safety, and verification

| Command | Purpose |
| --- | --- |
| `npm run db:verify` | Read-only PASS / FAIL / UNKNOWN summary of `docs/sql/verify-schema-readonly.sql` |
| `npm run db:backup` | Encrypted backup of the isolated local database in this phase |
| `npm run db:backup:verify` | Archive integrity check; optional `--restore-local` restoration test |
| `npm run benchmark` | Local calculation and isolated-database timings |

`db:verify` uses `BEGIN READ ONLY` and savepoints. It prints check status only. It does not print user rows, password hashes, session tokens, or progress notes. Local result: checks 1–12, 14, and 15 **PASS**; check 13 **UNKNOWN** because the optional Supabase CLI history table is absent.

Backup rules:

- Interactive passphrase entry; no password arguments.
- Archives go to `%USERPROFILE%\1011-backups`, outside the repo.
- AES-256-GCM with scrypt.
- Integrity is verified before the plaintext temp file is deleted.
- Existing archives are not overwritten.
- Passphrase is not stored with the archive.
- If `pg_dump` is present, the database password is passed through `PGPASSWORD`, not process arguments.
- `--owner-production` is refused in this phase.

Verified on synthetic data:

- Encrypted archive created with the COPY fallback.
- `db:backup:verify --restore-local` restored 3 users, 38 trackers, 18,100 entries, 269 journey events into throwaway database `tasbihtrack_restore`.
- The same integrity and restore checks were repeated during final validation.

Archive integrity is **not** a restoration test. Both were run locally. Neither used production data.

If `pg_dump` is wanted later, the shortest Windows path is: install PostgreSQL for Windows and select **Command Line Tools** only. No global database service is required.

---

## E. Synthetic datasets

| Size | User | Trackers | Entries |
| --- | --- | --- | --- |
| Small | `bench_small` | 3 | 100 |
| Medium | `bench_medium` | 10 | 3,000 |
| Large | `bench_large` | 25 | 15,000 |

Datasets include realistic dates, completed goals, milestones, and journey events. Seed totals after all three users: 3 users, 38 trackers, 18,100 entries, 269 events.

Synthetic password is development-only and is not a family credential.

---

## F. Benchmark results

These numbers are **local isolated** measurements from 27 December 2026. They are **not** production or Vercel/`iad1` timings.

### F.1 Calculation benchmarks

| Size | Payload | Tracker calculations | Insights aggregation |
| --- | --- | --- | --- |
| Small | 9,288 B | 0.16 ms | 0.07 ms |
| Medium | 255,202 B | 2.62 ms | 0.43 ms |
| Large | 1,261,979 B | 13.17 ms | 5.23 ms |

### F.2 Isolated database SQL

| User | Login lookup | Session lookup | Dashboard queries | Tracker detail | History | Dashboard payload |
| --- | --- | --- | --- | --- | --- | --- |
| `bench_small` | 0.58 ms | 1.37 ms | 1.78 ms | 0.45 ms | 0.54 ms | 32,819 B |
| `bench_medium` | 3.48 ms | 5.56 ms | 23.29 ms | 0.57 ms | 2.78 ms | 941,298 B |
| `bench_large` | 2.21 ms | 9.73 ms | 178.07 ms | 1.35 ms | 7.51 ms | 4,693,582 B |

Additional local measurements from the same final validation run:

- bcrypt compare for synthetic login: **375.49 ms** (cost 12).
- Add-progress transaction: **12.76 ms**.
- Local HTTP: `/` 13.53 ms; `/app/dashboard` HTML 11.32 ms / 20,309 B. Dashboard HTML is not client time-to-usable-data.
- Timings vary between runs. Payload sizes did not.
- Dashboard still loads all non-deleted trackers and entries. Large payload is the scaling problem.

A local browser session signed in as `bench_small` and rendered dashboard and history from the isolated database. Browser automation timings were not used as TTI figures.

Authenticated production baseline remains unmeasured.

---

## G. Remaining genuine blockers

1. Owner runs production read-only SQL and shares PASS/FAIL only.
2. Owner takes the first encrypted production dump.
3. Confirm Git auto-deploy, then approve a later `bom1` push.
4. Optional PostgreSQL client tools if `pg_dump` is preferred.
5. Production authenticated baseline after a safe isolated or approved preview environment.

---

## H. Authentication and performance preparation

**Design only. No major behavioural change in this phase.**

### H.1 React `cache()` does not dedupe independent HTTP requests

`cache()` memoizes within **one** React server request. It does not share results across:

- `GET /` and later `currentUserAction()`
- `currentUserAction()` and `listTrackersAction()`
- any two browser server-action calls

Current request boundaries:

1. `GET /` → `getCurrentUser()` → session join including `password_hash` + `last_seen_at` write.
2. Browser loads `/app/*` client layout.
3. `AuthProvider` → `currentUserAction()` → `getCurrentUser()` again. New HTTP request.
4. `DataProvider` → `listTrackersAction()` → `requireUser()` → `getCurrentUser()` again. New HTTP request.
5. Every later action repeats `requireUser()`.

`cache()` can still collapse duplicate lookups **inside** one of those requests. It cannot remove the cross-request waterfall.

### H.2 Implementation sequence for a later phase

1. Drop `password_hash` from session reads. Load it only for password change/recovery.
2. Throttle `last_seen_at` writes, for example every 15 minutes.
3. Add request-scoped `cache()` around cookie + session lookup for the current request only.
4. Add a server `/app` gate that checks the session before shipping the authenticated shell. Keep authorization in every server action.
5. Stop returning full history from `listTrackersAction`. Dashboard needs summaries; history/insights can page or aggregate on the server.
6. Compute tracker stats once per payload on the client, or send precomputed summaries.
7. Keep server-side authorization on every mutation. UI gating is not the security boundary.
8. Do not cache personalized HTML in `public/sw.js`. Keep the service worker identity-agnostic.
9. Keep IndexedDB snapshots and the offline queue keyed by `userId`. Account switch clears the previous snapshot and keeps the previous user’s pending queue.
10. Re-measure locally, then on an approved preview, before any production claim.

---

## I. Group Tasbih future compatibility

**Recommendations only. Not implemented.**

| Topic | Recommendation |
| --- | --- |
| Personal tracker isolation | Keep personal `trackers.user_id` ownership. Group work belongs in new tables, not shared personal rows. |
| Private reusable groups | `groups` owned by a creator, plus `group_members`. Default visibility private. |
| Creation | Any registered user may create a group. Creation is not an owner-only action. |
| Invitations | Store invitation token hashes, expiry, and single-use consume. Do not put raw tokens in logs. |
| Targets | Support a collective target and optional individual targets. Do not overload personal `target_count` for group totals. |
| Allocations | Equal, custom, and open allocations as explicit modes. Open mode records contribution without a required share. |
| Contribution history | Append-only `group_contributions` keyed by group, member, and idempotent client id. |
| Concurrency | Use transactions and `SELECT … FOR UPDATE` on the group or allocation row, matching current entry writes. |
| Mobile performance | Group home should load summaries, not every member’s full personal history. |
| Celebrations | Separate personal milestone events from group milestone events. A group celebration must not reveal another member’s private trackers. |

Existing composite FKs and per-query `user_id` predicates remain the personal-data boundary. Group reads need their own membership checks.

---

## J. Release safety

- Tracked docs contain no database URLs, passwords, or session secrets.
- `.env.development.local`, `.local/`, and backup archives are gitignored.
- Mumbai `vercel.json` is unchanged.
- No production dashboard changes, migrations, push, or deploy.
- No real family accounts were used.

Local commits on `main` ahead of `origin/main`:

1. `7368b40` — deterministic weeklyComparison tests  
2. `9e50e89` — Phase 1 and 2A reports  
3. `ef4cd56` — Mumbai `bom1` pin  
4. `3020497` — Phase 2B environment, backup, schema docs  
5. `febcace` — Vercel Hobby confirmation  
6. `4e9fcd0` — Next.js 15.5.31  
7. `7237196` — Sharp 0.35.6  
8. `196f812` — transitive security overrides  
9. `6b0faa1` — Zod array caps  
10. `3d202f8` — isolated local Postgres and owner utilities  
11. `6aaae1b` — lint declaration parse and backup password handling  
12. this report commit, after it is created  

---

## K. Validation evidence

| Check | Result |
| --- | --- |
| `npm test` | Pass — 29 files, 255 tests |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `npm run lint:sql` | Pass — migrations `0001`–`0005` and verify SQL |
| `npm run avatars:verify` | Pass — 2 characters, 56 PNGs |
| `npm run build` | Pass — Next.js 15.5.31 |
| `npm audit --omit=dev` | 1 remaining high: Zod 3.x |
| `npm audit` | 17 findings, mostly development tooling |
| `npm run db:verify` | Pass locally; check 13 UNKNOWN |
| `npm run db:backup -- --test` | Pass — encrypted synthetic archive |
| `npm run db:backup:verify -- --restore-local` | Pass — integrity and local restore |
| `npm run benchmark` | Pass — calculation, SQL, bcrypt, local HTTP |
| Production client bundle | No `embedded-postgres` or backup utilities in `.next/static` |

`npm run db:test` was not pointed at production.

---

## L. Exact owner actions

1. In Supabase SQL Editor, run `docs/sql/verify-schema-readonly.sql` one block at a time. Share PASS/FAIL, not row data.
2. Take the first encrypted production dump with the owner backup procedure. Store it outside Git.
3. Confirm whether pushing `main` auto-deploys.
4. After the dump exists, approve a later push of the local `bom1` pin if desired. Keep Fluid Compute enabled and one function region.
5. Optional: install PostgreSQL Command Line Tools if `pg_dump` backups are preferred.
6. Review the Zod 4 upgrade as a separate later change.
7. Review the auth optimization and Group Tasbih notes before any implementation.

Local development, when wanted:

```text
npm run db:dev
npm run db:seed
npm run db:verify
npm run dev
```

---

## M. Status classification

### 1. Implemented and verified

- Next.js, Sharp, and compatible transitive security patches
- Zod 3 array-cap mitigation
- Isolated local PostgreSQL 17.12, migrations, synthetic seed
- `db:verify`, local encrypted backup, archive integrity, local restore drill
- Calculation and isolated-database benchmarks
- Local authenticated browser sign-in against synthetic data
- Quality gates listed in section K

### 2. Implemented but unverified

- `pg_dump` custom-format backup path, because `pg_dump` is not installed on this machine
- Production use of the backup utility
- Production `db:verify` against Supabase

### 3. Design only

- Authentication and performance optimization sequence
- Group Tasbih architecture
- Password recovery remains the earlier Phase 2A design

### 4. Blocked by external dependencies

- Production schema results
- Production dump and restore drill
- Production authenticated baseline
- `bom1` deploy confirmation

### 5. Deferred to future phases

- Auth performance implementation
- Group Tasbih implementation
- Zod 4 major upgrade
- JSON backup v3 with journey events
- Push and production deploy

---

## N. Overall development progress

Independent Phase 2B development-readiness work is in place locally: patched production dependencies where a compatible fix existed, an isolated Windows PostgreSQL environment, owner commands, synthetic datasets, and local measurements.

Phase 2B is **not complete**. Production schema confirmation, the first production dump, and any deploy remain owner actions. Stop here before production access, production migration, push, or deployment.
