# 1011 Tracker — Phase 2A Baseline

**Project:** 1011 Tracker (formerly TasbihTrack)  
**Phase:** 2A — Environment verification, backup readiness, performance baseline, quality-gate repair  
**Date:** 27 December 2026  
**Starting point:** Phase 1 investigation, accepted by the owner  
**Production URL:** https://tasbih-track.vercel.app  
**Repository:** https://github.com/yasirsd/TasbihTrack  
**Branch:** `main` at `69e357547435e28c765234ac5b734d0a2ddc1a53` (`final fixes`, 20 August 2026)  
**Working tree at Phase 2A start:** `main` matched `origin/main`; untracked `docs/` from Phase 1

This phase preserves the existing application, all user accounts, all trackers, and all Dhikr history. No production migration was applied. No production database was read or written. No push or deploy was performed.

Incomplete and unverified checks are listed explicitly. Authenticated performance numbers were **not** fabricated.

**Phase 2B update (27 December 2026):** the owner confirmed from the Supabase dashboard that project `tasbihtrack-db` is on the Free plan, Healthy, in South Asia (Mumbai) / `ap-south-1`, with no platform backups. The owner later confirmed from the Vercel dashboard that project `tasbih-track` is Hobby (Free), Fluid Compute enabled, current function region `iad1`, one allowed function region, GitHub repo `yasirsd/TasbihTrack`. See `docs/PHASE2B_ENVIRONMENT.md`. Production functions were still measured in `iad1` after those confirmations. Local `vercel.json` now pins `bom1` and has not been pushed.

---

## A. Confirmed environment information

### A.1 Git

| Item | Finding | Status |
| --- | --- | --- |
| Local branch | `main` | Confirmed |
| Local HEAD | `69e357547435e28c765234ac5b734d0a2ddc1a53` | Confirmed |
| `origin/main` | Same SHA | Confirmed |
| GitHub `main` | Same SHA, message `final fixes` | Confirmed via GitHub API |
| Tracking | `main` tracks `origin/main` and is up to date | Confirmed |
| Feature branches / worktrees | None created | Followed |
| Push / deploy | Not performed | Followed |

### A.2 Local machine and tooling

| Item | Finding |
| --- | --- |
| OS | Windows 10 |
| Timezone | India Standard Time (UTC+05:30) |
| Node / npm | Available (`npm test`, `lint`, `typecheck`, `build` ran) |
| `.env.local` | **Absent** |
| `.env.example` | Present; names `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`, `SESSION_SECRET` |
| Process env `POSTGRES_URL` / `SESSION_SECRET` / `DATABASE_URL` | Unset |
| `vercel` CLI | Missing |
| `supabase` CLI | Missing |
| `gh` CLI | Missing (GitHub public API used instead) |
| `psql` / `postgres` / Docker | Missing |
| WSL | `wsl.exe` present; no Linux distribution is installed |
| `~/.vercel` / `~/.supabase` | Absent |

There is **no authorized local database session** on this machine.

### A.3 Vercel

| Item | Finding | Status |
| --- | --- | --- |
| Production host | `https://tasbih-track.vercel.app` | Confirmed live |
| Deployment URL host | `tasbih-track-mw84doumc-yasirsds-projects.vercel.app` | Confirmed from GitHub deployment status |
| Vercel project | `tasbih-track` | Owner dashboard, Phase 2B |
| Function execution region | `iad1` (US East) | Confirmed from live `x-vercel-id` and owner dashboard |
| Edge that accepted this investigation request | `bom1` (Mumbai) | Confirmed from live `x-vercel-id` |
| `vercel.json` | Absent during Phase 2A. Phase 2B added a local `bom1` pin; not deployed. | Updated in Phase 2B |
| Function region pin in repo | None during Phase 2A; Vercel default is `iad1` | Confirmed at Phase 2A time |
| Vercel plan | Hobby (Free) | Owner dashboard, Phase 2B |
| Fluid Compute | Enabled | Owner dashboard, Phase 2B |
| Allowed function regions | One | Owner dashboard, Phase 2B |
| Connected GitHub repository | `yasirsd/TasbihTrack` | Owner dashboard, Phase 2B |
| Function-region support under current plan | Hobby = 1 region. A single-region `bom1` pin is valid. | Confirmed |

Live headers observed on 27 December 2026:

- `/` → HTTP 200, `x-vercel-id: bom1::iad1::…`, `x-vercel-cache: MISS`
- `/app/dashboard` → HTTP 200, `x-vercel-id: bom1::iad1::…`, `x-vercel-cache: MISS`
- `/sw.js` → HTTP 200, `x-vercel-id: bom1::…`, `x-vercel-cache: HIT`, VERSION `1011-v5`
- Production CSS: `/_next/static/css/7226b64bd72602b6.css` (same hash as Phase 1)

### A.4 Supabase

| Item | Finding | Status |
| --- | --- | --- |
| How the app uses Supabase | Managed Postgres via `pg` and `POSTGRES_URL`. No Supabase Auth, PostgREST, or Realtime. | Confirmed from code |
| Project name | `tasbihtrack-db` | Owner dashboard, Phase 2B |
| Actual database region | South Asia (Mumbai), AWS `ap-south-1` | Owner dashboard, Phase 2B |
| Plan | Free | Owner dashboard, Phase 2B |
| Status / compute | Healthy, Nano; CPU 3%, RAM 52%, disk 15%, connections 6/60 | Owner dashboard, Phase 2B |
| Platform backups | Last backup: none | Owner dashboard, Phase 2B |
| Production migration level | Dashboard: no migrations recorded. Repo contains `0001`–`0005`. Applied schema still needs the read-only SQL checks. | Partially confirmed |
| Isolated non-production database | **None found** | Confirmed absent on this machine |

### A.5 Git push and automatic deployment

GitHub Deployments for this repository show `vercel[bot]` creating a **Production** deployment for each recent `main` commit, including:

| GitHub deployment ID | SHA | Created (UTC) | Status |
| --- | --- | --- | --- |
| `6009484338` | `69e3575` | 2026-08-20T19:46:51Z | success |
| `6000988402` | `fa0cea2` | 2026-08-20T11:08:52Z | Production |
| `5998052991` | `50d25c0` | 2026-08-20T07:46:28Z | Production |

**Conclusion:** pushing `main` is expected to deploy production automatically. Phase 2A therefore stays local. Vercel dashboard confirmation of the Git integration setting is still required before any later push.

### A.6 What the owner needs to provide

Provide these through the dashboards or a local CLI login on the owner’s machine. Do **not** paste secrets into chat.

1. Vercel project Settings → Functions: current function region and plan name.
2. Vercel project Settings → Git: confirm Production Branch = `main` and automatic deployments.
3. Supabase Project Settings → General: project ref and **database region**.
4. Supabase Project Settings → Billing / Plan: Free, Pro, or other.
5. Supabase Database → Backups: whether daily backups or PITR are enabled.
6. Supabase SQL editor or migration history: applied migrations through `0005` or otherwise.
7. An isolated non-production Postgres (second Supabase project, or local Postgres) plus a local `.env.local` that points **only** at that database.
8. Optional: install and sign in to Vercel CLI and Supabase CLI on the owner machine if later phases should re-verify without dashboard screenshots.

---

## B. Production deployment verification

| Check | Result |
| --- | --- |
| Production deployment commit equals `69e3575` | **Yes.** GitHub deployment `6009484338` is SHA `69e357547435e28c765234ac5b734d0a2ddc1a53`. |
| Deployment status | **success** — “Deployment has completed” |
| Deployment ID | GitHub `6009484338`; status `17088269491` |
| Target | `https://tasbih-track-mw84doumc-yasirsds-projects.vercel.app` |
| Live site still serving that generation | **Consistent.** SW `1011-v5` and CSS hash `7226b64bd72602b6` match Phase 1 and the local tree at `69e3575`. |
| Function region still `iad1` | **Yes**, reconfirmed 27 December 2026 |
| Local uncommitted Phase 2A work deployed | **No** |

Production currently matches commit `69e3575`. Phase 2A code and docs exist only locally until a later approved push.

---

## C. Database and backup readiness

### C.1 Platform backup availability

**Phase 2B:** owner confirmed Free plan and **no backups**. Free projects have no automatic backups and no PITR.

Public Supabase documentation (checked 27 December 2026):

| Plan | Automatic backups | PITR |
| --- | --- | --- |
| Free | None. Manual dump required. | Not available |
| Pro | Daily backups, 7-day retention | Paid add-on |
| Team | Daily backups, 14-day retention | Paid add-on |
| Enterprise | Up to 30 days | Paid add-on |

PITR, when enabled, replaces daily backups and has a worst-case RPO of about two minutes. Restoring PITR **replaces** the current database. Supabase’s own guidance is to restore into a **new project** when current data must be preserved.

Phase 2A could not see the dashboard. Phase 2B owner confirmation: Free plan, no backups, no PITR.

### C.2 Existing export / import

`exportBackupAction` writes JSON backup version 2:

- Included: non-deleted `trackers` and `progress_entries` for the signed-in user
- Omitted: `tracker_events` (journey), deleted rows, sessions, profile fields beyond username, other users

`importBackupAction`:

- Deletes **all** of that user’s trackers (cascade removes entries and events)
- Reinserts trackers and entries from the file
- Does **not** restore journey events
- Assigns new tracker IDs

Phase 1 finding stands: per-user JSON export is useful as a personal copy of counts and history entries, and is **not** a complete disaster-recovery backup.

A full platform dump (`pg_dump` / Supabase backup) includes users, sessions, trackers, progress, and journey events. That is the only currently available complete backup shape.

### C.3 What a complete backup must contain

To preserve accounts, trackers, and Dhikr history:

- `users` (IDs, usernames, password hashes, profile, preferences)
- `sessions` (optional for history; required if live sessions should survive)
- `login_attempts` (optional)
- `trackers`
- `progress_entries`
- `tracker_events`
- Applied schema / migration level

### C.4 Secure backup and recovery procedure

**Before any later production change:**

1. Owner opens Supabase Dashboard → Database → Backups and records plan, latest backup timestamp, retention, and PITR on/off. Screenshot the metadata only; do not export secrets.
2. Owner takes a logical dump from a trusted machine:

   ```text
   pg_dump --format=custom --no-owner --file=1011-prod-YYYYMMDD.dump "<NON_POOLING_URL>"
   ```

   Use the non-pooling URL locally. Do not put the URL in the command history that will be shared. Prefer an env var already loaded in that private shell.
3. Store the dump encrypted, offline, and outside this git repository. Never commit dumps, JSON exports of real accounts, or `.env.local`.
4. Each signed-in user may also download the in-app JSON export as a secondary personal copy. Treat it as incomplete.
5. Record row counts privately: users, trackers, progress_entries, tracker_events.

**Restore drill (isolated database only):**

1. Create or use a non-production database with the same migrations `0001`–`0005`.
2. Restore the dump into that isolated database only.
3. Verify counts and a sample of tracker totals against the private count sheet.
4. Point a local app at the isolated database and sign in with a **synthetic** or owner-controlled test account, never by loading real family sessions into an agent-driven browser.
5. Confirm journey events exist after restore. JSON import will not recreate them.

**Rollback options, in order:**

1. If a bad deploy happens and the database is untouched: Vercel Instant Rollback to the previous production deployment (`69e3575` / `6009484338`).
2. If a bad migration or data write happens and Pro daily backups exist: restore the backup into a **new** Supabase project, verify, then cut `POSTGRES_URL` over. Do not restore over production until the owner explicitly accepts downtime and data loss after the backup timestamp.
3. If PITR exists: restore to a new project at the chosen timestamp, verify, then cut over.
4. If the project is Free: the offline `pg_dump` is the recovery source. Restore into a new project.

**Never:** restore into production as a test; run `importBackupAction` against production as a drill; commit dumps.

### C.5 Restore verification in this phase

**Not performed.** There is no isolated non-production database, no `pg_dump`/`psql`, and no authorized dump. Production was not touched.

---

## D. Fixed test and validation evidence

### D.1 Root cause

Production `weeklyComparison` starts the week on Sunday (`today.getDay()`), then counts:

- this week: Sunday through today
- last week: previous Sunday through Saturday

The old test built “last week” as `today - 8 days`. That assumption is false on Sunday. On Sunday 27 December 2026, eight days earlier is Saturday 19 December, which belongs to the week before last. The test expected `lastWeek === 100` and received `0`.

The production calculation is consistent with Sunday-start weeks. It was **not** changed.

### D.2 Test repair

File: `lib/calculations/pace.test.ts`

- Fake timers freeze a local calendar day.
- Fixed dates cover Wednesday, Sunday, Saturday, and Monday.
- Sunday case asserts that eight days ago is excluded and that last Saturday counts as last week.
- IST midnight boundary cases freeze `2026-12-26T18:30:00.000Z` and `18:29:00.000Z` and assert against `todayKey()`, so the expectation follows the same local-date rule as production on this IST machine and would still be coherent in another local zone.
- `afterEach` restores real timers.

### D.3 Suite result

```text
npm test
Test Files  26 passed (26)
Tests       242 passed (242)
```

Phase 1 had 236 tests with 1 Sunday failure. The weeklyComparison suite now has additional boundary cases, so the total is 242.

---

## E. Authenticated performance baseline

### E.1 Status: blocked — no measurements recorded

Authenticated timings were **not** collected. Recording invented login, dashboard, or query-count numbers would violate the Phase 2A brief.

Blockers:

- No isolated non-production database
- No local Postgres / Docker / WSL distro
- No `.env.local` and no `POSTGRES_URL`
- Production load-testing and real family accounts are forbidden

### E.2 What can be stated without authenticated runs

These are code and public-build facts, not a substitute baseline:

| Observation | Source |
| --- | --- |
| Functions currently run in `iad1`; this client hits `bom1` | Live `x-vercel-id` |
| `/app/*` is a client layout; unauthenticated visit paints “Preparing your journey…” then redirects | `app/app/layout.tsx` |
| Welcome `/` does a server session lookup | `app/page.tsx` |
| After hydration, `currentUserAction` looks up the session again | auth client + `getCurrentUser` |
| Each later server action calls `requireUser()` → session join + `last_seen_at` write | `lib/server/session.ts` |
| Session select currently includes `u.password_hash` | `getCurrentUser` |
| Dashboard/History/Insights load **all** non-deleted trackers and entries | `listTrackersAction` |
| Dashboard first-load JS | 226 kB (this Phase 2A production build) |
| History first-load JS | 208 kB |
| Insights first-load JS | 122 kB |

### E.3 Required environment before a real baseline

1. Isolated database with migrations `0001`–`0005`.
2. Synthetic users only, for example `perf_short` and `perf_long`.
3. Short dataset: 2–3 trackers, tens of entries.
4. Long-history dataset: several trackers, thousands of entries spanning years, plus journey events.
5. Local `next start` or a Vercel Preview that uses the isolated database, never production.
6. Browser Performance + server logs for query counts. Cold = first request after process start. Warm = repeat after caches and pool are hot.

### E.4 Measurement sheet to fill later

| Interaction | Cold | Warm | DB queries | Requests | Payload | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Login duration | blocked | blocked | blocked | blocked | blocked | Includes bcrypt cost 12 |
| Dashboard time to usable data | blocked | blocked | blocked | blocked | blocked | |
| Dashboard navigation | blocked | blocked | blocked | blocked | blocked | |
| Open tracker details | blocked | blocked | blocked | blocked | blocked | Includes journey events |
| Add progress round-trip | blocked | blocked | blocked | blocked | blocked | |
| History loading | blocked | blocked | blocked | blocked | blocked | |
| Insights loading | blocked | blocked | blocked | blocked | blocked | |
| Session validation | blocked | blocked | blocked | blocked | blocked | |
| JS load / execute | blocked | blocked | — | — | — | Use production build |

Repeat the sheet for the long-history user.

---

## F. Recommended region configuration

### F.1 Decision rule

Pin Vercel functions to the compute region that matches the **confirmed** Supabase database region. Do not pin from user geography alone. Mumbai users currently enter at `bom1`, then wait for `iad1` functions. If the database is also far from `iad1`, every query pays a second long hop.

Phase 2A left the region unconfirmed. Phase 2B owner confirmation: database is Mumbai `ap-south-1`, so the target function region is `bom1`.

### F.2 Mapping to use after the owner confirms the DB region

| If Supabase region is | Pin Vercel functions to | Why |
| --- | --- | --- |
| `ap-south-1` (Mumbai) | `bom1` | Same city / AWS region as typical Supabase Mumbai |
| `ap-southeast-1` (Singapore) | `sin1` | Closest Vercel compute region |
| `ap-northeast-1` (Tokyo) | `hnd1` | Closest Vercel compute region |
| `eu-central-1` (Frankfurt) | `fra1` | Closest Vercel compute region |
| `eu-west-1` (Ireland) | `dub1` | Closest Vercel compute region |
| `eu-west-2` (London) | `lhr1` | Closest Vercel compute region |
| `us-east-1` (N. Virginia) | `iad1` | Already the current function region; colocation is already correct, and India users would still pay the India↔US hop |
| Other | Choose the Vercel region in the same cloud region, or the nearest listed Vercel region | Confirm against [Vercel regions](https://vercel.com/docs/regions) |

If the database is in Mumbai, `bom1` is the suitable function region for both query latency and the current India user path.

### F.3 Plan support

- Public Vercel docs: Hobby = single function region; Pro = 3; Enterprise = all.
- Hobby has been allowed to choose a non-`iad1` region, including `bom1`, since 2022.
- Phase 2B owner confirmation: this project is Hobby and allows one function region. The local pin lists only `bom1`.

### F.4 Configuration

Phase 2B added local `vercel.json`:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "regions": ["bom1"]
}
```

Official Vercel docs: `regions` overrides the dashboard function region; Hobby may select any single region. The file is committed locally and has **not** been pushed or deployed. Production remains `iad1` until an approved deploy.

### F.5 Expected improvement

If functions move from `iad1` to the DB region:

- Each session lookup and each `listTrackersAction` query avoids a cross-continent function→database RTT.
- India users also avoid Mumbai→US East on every dynamic document and server action, **if** the chosen region is `bom1`.
- Static assets already cache at the edge; they are not the main authenticated cost.
- bcrypt login cost remains; region change does not remove hashing time.

The size of the improvement must be measured on the isolated baseline after the pin, not assumed.

### F.6 How to verify the resulting function region

1. Deploy only after owner approval.
2. Request `https://tasbih-track.vercel.app/app/dashboard`.
3. Read `x-vercel-id`. Format is `edge::function::id`. The second token is the function region.
4. Confirm the Vercel deployment summary lists the same function region.
5. Re-run the authenticated baseline on the isolated environment first if a Preview deployment is available.

### F.7 Rollback

1. Remove the `regions` key, or set it back to `["iad1"]`.
2. Redeploy, or use Vercel Instant Rollback to the previous production deployment.
3. Re-check `x-vercel-id` and confirm the second token is `iad1`.

Do not migrate the database to another region as part of this change.

---

## G. Authentication optimization plan

**Design only. Not implemented in Phase 2A.**

### G.1 Current waterfalls

1. `GET /` → `getCurrentUser()` → Postgres session join, including `password_hash`, plus async `last_seen_at` update.
2. Browser loads client JS for `/app/*`.
3. `AuthProvider` calls `currentUserAction()` → `getCurrentUser()` again.
4. `DataProvider` calls `listTrackersAction()` → `requireUser()` → `getCurrentUser()` a third time, then two history queries.
5. Every later action repeats `requireUser()`.

Unauthenticated `/app/dashboard` still downloads the app shell and shows a loading gate.

### G.2 Request-scoped session deduplication

Use React `cache()` around the cookie read + session lookup so one server request performs at most one session join, even if layout, page, and several actions call `requireUser()`.

Keep authorization on the server. Deduplication is an in-request memo, not a cross-request session cache.

### G.3 Remove `password_hash` from session queries

`getCurrentUser()` does not need the hash. Select identity and profile columns only. Load `password_hash` only in `changePasswordAction` and the future recovery consume path.

### G.4 Reduce `last_seen_at` writes

Current code writes `last_seen_at` on every `getCurrentUser()` call.

Proposed rule: update only when `last_seen_at` is older than a threshold, for example 15 minutes, or skip the write on read-only navigations. Session expiry remains driven by `expires_at`.

### G.5 Protected-page gating

Preferred shape:

- Keep `/` as a server gate.
- Add a **server** `/app` layout or middleware that checks the session cookie before rendering protected HTML.
- Unauthenticated users redirect to `/` without shipping the full authenticated client tree first.
- Continue to authorize every data operation in server actions. UI gating is not the security boundary.

Middleware must not become a second auth system. It may check cookie presence and optionally a cheap session existence query; full authorization stays in actions.

### G.6 PWA and personalized HTML

Current service worker:

- Precaches `/`, `/app/dashboard`, `/app/history`, `/app/insights`, `/app/profile`.
- Navigation handler is network-first and **writes the HTML response into the shared `1011-v5` cache**.
- Default GET handler does not write authenticated JSON.

If `/app/dashboard` later server-renders the signed-in user’s name, trackers, or totals, that HTML must **not** enter the shared service-worker cache. Otherwise User B on the same browser profile can receive User A’s cached document while offline.

Required rules for any auth SSR work:

1. Do not cache personalized HTML in `public/sw.js`.
2. Keep the service worker identity-agnostic.
3. Keep IndexedDB snapshots and the write queue keyed by `userId`.
4. Preserve account-switch behaviour: clear the previous snapshot, keep the previous user’s pending queue.
5. Preserve pending offline progress across app updates; bump SW `VERSION` only with a cache strategy that does not drop the IndexedDB queue.
6. Offline reads may continue from IndexedDB. Offline writes still flush through authorized server actions.
7. If navigations remain cacheable, cached `/app/*` documents must stay generic shells, with personal data loaded after auth.

### G.7 Implementation order (later phase)

1. Drop `password_hash` from the session select.
2. Add request-scoped `cache()`.
3. Throttle `last_seen_at`.
4. Add server-side `/app` gate without personalized HTML.
5. Update SW navigation caching so personalized responses are never stored.
6. Re-measure the authenticated baseline.

---

## H. Minimal password recovery design

**Design only. No recovery UI, CLI, or migration in Phase 2A.**

Existing passwords stay valid until a user voluntarily changes or resets them.

### H.1 Owner-preferred flow

1. Sign-in form gains a **Forgot password** link.
2. The page tells the user to contact the owner privately. It does not collect email or SMS.
3. The owner verifies the person out of band, then issues a recovery code with an owner-only CLI.
4. The user opens a recovery form: username, recovery code, new password, password confirmation.
5. On success, the password hash is replaced, all sessions are revoked, and the user signs in with the new password.

No public admin dashboard. No email/SMS. No public recovery-request table unless a later review finds a justified need. For 4–5 known users, owner issuance is enough.

### H.2 Token rules

| Rule | Design |
| --- | --- |
| Generation | `crypto.randomBytes(32)` → base64url, shown once to the owner |
| Storage | HMAC-SHA256 with a server secret, same pattern as session tokens. Store only the hash. |
| Expiry | 30–60 minutes, owner-configurable in CLI default 60 |
| Single use | `consumed_at` set in the same transaction as the password update |
| Previous tokens | Issuing a new code invalidates unused codes for that user |
| Sessions | After reset, delete **all** sessions for that user |
| Identity | `users.id` unchanged; trackers, entries, and events unchanged |
| Logs | Log username and token id only. Never log the plaintext code or password |
| Failure response | Generic: “Recovery failed. Check the details or contact the owner.” |
| Rate limit | Reuse the login-attempt window, plus a per-username recovery-attempt counter |
| Password rules | Same `passwordSchema` and bcrypt cost 12 as registration |

### H.3 Proposed schema (not applied)

```sql
create table public.password_recovery_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
```

Enable RLS, revoke `anon` / `authenticated`, same as other server-only tables.

Consume path, one transaction:

1. Normalize username.
2. HMAC the submitted code.
3. `select … for update` the unused, unexpired row for that user and hash.
4. If missing, record a failed attempt and return the generic error.
5. Update `users.password_hash`.
6. Set `consumed_at = now()`.
7. Delete all `sessions` for the user.
8. Commit.

### H.4 Owner CLI, kept out of agent logs

Proposed command, run only by the owner on a private machine:

```text
node scripts/issue-recovery-code.mjs --username <name>
```

Requirements:

- Reads `POSTGRES_URL` and recovery HMAC secret from the owner’s local environment, not from chat.
- Prints the plaintext code **once** to the owner’s terminal.
- Writes only the hash to the database.
- The development agent must not run this command.
- The owner must not paste the code into Cursor, GitHub, or any shared log.
- Delivery is private: in person, or a private message the owner already uses with that family member.

If a later phase implements the CLI, its README should say: run it yourself; do not ask the agent to issue a live code.

### H.5 What stays unchanged

- Current password hashes remain valid.
- Change-password continues to require the current password.
- User IDs and historical Dhikr rows are not rewritten.

---

## I. Remaining blockers and owner decisions

| ID | Blocker / decision | Needed from owner |
| --- | --- | --- |
| I1 | Supabase database region | **Resolved in Phase 2B:** Mumbai `ap-south-1` |
| I2 | Supabase plan, backups, PITR | **Resolved in Phase 2B:** Free, no backups, no PITR |
| I3 | Production migration level unknown | Run `docs/sql/verify-schema-readonly.sql` |
| I4 | Vercel plan | **Resolved in Phase 2B:** Hobby (Free), Fluid Compute enabled, one function region |
| I5 | No isolated non-production database | Second project or local Postgres + synthetic data |
| I6 | Authenticated baseline not measured | Depends on I5 |
| I7 | Restore drill not run | Depends on I5 and a private dump |
| I8 | Vercel/Supabase CLI not installed | Optional; dashboards are enough |
| I9 | Confirm Git auto-deploy before any push | Vercel Git settings |
| I10 | Approve recovery design in section H | Yes / changes |
| I11 | Approve later region pin | Local `bom1` pin prepared in Phase 2B; deploy still needs approval |
| I12 | Production dependency advisories | Review section D/quality; no blind upgrade in 2A |

---

## J. Proposed next implementation scope

Stop here until the owner reviews this report. Suggested next slice, still without production migration until backups are confirmed:

1. Owner completes I1–I5 and takes the private dump in section C.4.
2. Establish the isolated database and synthetic short/long datasets.
3. Capture the authenticated baseline in section E.4.
4. After region confirmation, pin functions in a dedicated change and re-measure.
5. Implement authentication optimizations in section G, with the PWA cache rule.
6. Implement recovery from section H, including the owner CLI.
7. Optionally extend JSON backup to version 3 with journey events, without changing user IDs.

Out of scope until explicitly approved: production deploy, schema migration, region pin, recovery implementation, dependency upgrades.

---

## K. Overall development progress

| Area | Phase 2A result |
| --- | --- |
| Environment verification | Local/git/production deploy confirmed. Vercel function region confirmed `iad1`. Supabase region/plan/migrations unverified. |
| Production match to `69e3575` | Confirmed |
| Backup readiness | Procedure written. Live backup status unverified. Restore drill blocked. |
| Flaky Sunday test | Root cause confirmed. Test made deterministic. 242/242 passed. |
| Authenticated performance baseline | Blocked. No fabricated numbers. |
| Region design | Mapping and rollback written. Final pin waiting on DB region. Production unchanged. |
| Auth performance design | Written. Not implemented. |
| Password recovery design | Written to owner preference. Not implemented. |
| Quality gates | Tests, typecheck, lint, SQL lint, avatars, production build passed. `db:test` skipped. |
| Production deploy / schema migration | Not done |

### Quality-gate log

| Check | Result |
| --- | --- |
| `npm test` | Pass — 26 files, 242 tests |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass — no ESLint warnings or errors |
| `npm run lint:sql` | Pass — migrations `0001`–`0005` |
| `npm run avatars:verify` | Pass — 2 characters, 56 PNGs |
| `npm run build` | Pass — Next.js 15.5.23 |
| `npm run db:test` | **Skipped.** Script loads `.env.local`, requires `POSTGRES_URL`, and runs `select 1`. No isolated test database exists. It was not pointed at production. |
| `npm audit --omit=dev` | 6 production findings: 1 critical, 3 high, 2 moderate. See below. |
| `npm audit` | 22 total findings including development-only packages. |

Production dependency findings (`npm audit --omit=dev`), no upgrades applied:

| Package | Severity | Notes |
| --- | --- | --- |
| `next@15.5.23` | critical | Multiple Next advisories; audit wants `15.5.31`, outside the pinned `15.5.23` |
| `sharp` | high | Transitive via Next / image pipeline |
| `zod@3.25.76` | high | Audit wants Zod 4, a breaking change |
| `source-map-js` | high | Transitive |
| `postcss-selector-parser` | moderate | Transitive |
| `semver` | moderate | Transitive |

Development-only extras include Vitest/Vite/esbuild, happy-dom, tinypool, ESLint stack, `cross-spawn`, `js-yaml`, `brace-expansion`, `minimatch`. These affect local tooling, not the production runtime, unless a later review shows otherwise.

No blind upgrades were run.

### Files changed in Phase 2A

- `lib/calculations/pace.test.ts` — deterministic weeklyComparison tests
- `docs/PHASE2A_BASELINE.md` — this report
- `docs/PHASE2A_BASELINE.html` — HTML companion
- Phase 1 reports remain in `docs/` as the accepted starting point

Production application code, schema, region config, and auth/recovery behaviour are unchanged.
