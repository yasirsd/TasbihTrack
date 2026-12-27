# 1011 Tracker — Phase 1 Current-State Investigation

**Project:** 1011 Tracker (formerly TasbihTrack)  
**Phase:** 1 — Investigation only  
**Date:** 27 December 2026  
**Investigator role:** Full-stack, performance, security, architecture  
**Production URL observed:** https://tasbih-track.vercel.app  
**Repository:** https://github.com/yasirsd/TasbihTrack  
**Branch:** `main` at `69e3575` (`final fixes`, 20 August 2026)  
**Working tree at start:** clean, up to date with `origin/main`

This report records what the code, local validation, and public production surface actually show. Previous markdown (`PHASE2.md`, `RELEASE_CHECKLIST.md`) was treated as historical, then checked against the current tree.

No application code was refactored. No production data was read or written. No migrations, commits, or deploys were performed.

---

## A. Executive summary

1011 Tracker is a small, production Next.js PWA used by a close circle of about 4–5 people to track long-term Dhikr goals. The product is feature-complete for daily use: username/password accounts, trackers, progress, history, calendar, insights, streaks, milestones, offline add-progress, backup/restore, appearance, avatars, and installable PWA.

The architecture is coherent. The browser never talks to Postgres. Next.js server actions own authentication, authorization, and writes. Sessions are opaque HttpOnly cookies. Passwords are bcrypt hashes. User isolation is enforced in application queries, with composite foreign keys and locked-down Supabase Data API roles as defence in depth.

The noticeable slowness is explained by several compounding, evidence-backed factors:

1. **Measured region split.** From this investigation network, Vercel served HTML from the Mumbai edge (`bom1`) while serverless functions ran in US East (`iad1`). Every authenticated action pays a transcontinental hop before it even reaches Postgres.
2. **Client-heavy app shell.** Authenticated routes are client components. Dashboard first-load JS is **226 kB gzipped** (Next build) and about **792 kB uncompressed** across production chunks. Unauthenticated `/app/dashboard` paints “Preparing your journey…”, then redirects home.
3. **Sequential session work.** The welcome page looks up the session in Postgres. After hydration, the client looks it up again. Every later server action looks it up a third time and also writes `last_seen_at`.
4. **Full-history payload.** `listTrackersAction` returns every non-deleted tracker and every non-deleted progress entry for the user. Dashboard, History, Insights, and tracker cards all recompute from that full array.

Account recovery is the largest product gap. There is no email on the account, no forgot-password flow, and no owner recovery tool. Change-password works only when the user still knows the current password.

Baseline quality is mostly healthy: typecheck, lint, SQL lint, avatar verification, and production build all passed. **One unit test failed** because it is calendar-sensitive and today is Sunday. Authenticated journeys could not be exercised: there is no local `.env.local`, and production credentials were not used.

**Recommended next action:** owner review of this report, then a Phase 2 that (1) confirms Vercel/Supabase regions, (2) adds owner-assisted password recovery, and (3) removes the largest latency waterfalls — without changing account identity or historical rows.

---

## B. Current architecture

### B.1 Git and documentation

| Item | Finding |
| --- | --- |
| Branch | `main` |
| Remote | `origin` → `https://github.com/yasirsd/TasbihTrack.git` |
| HEAD | `69e357547435e28c765234ac5b734d0a2ddc1a53` — `final fixes` — 20 Aug 2026 |
| History | 16 commits from `4058124 tasbih track setup` through Supabase, avatars, clay styling |
| Working tree | Clean at investigation start |
| README | **Missing** |
| Docs present | `PHASE2.md`, `DESIGN_SYSTEM.md`, `RELEASE_CHECKLIST.md`, `THIRD_PARTY_NOTICES.md`, `certs/README.md` |
| CI | No `.github/` workflows |
| `vercel.json` | Absent — region is platform default, not pinned in repo |

Documentation drift (verified against code):

- `PHASE2.md` still says the offline write queue is not built. The queue exists in `lib/cache/local-cache.ts` and `components/data/data-context.tsx`.
- `RELEASE_CHECKLIST.md` lists migrations `0001` and `0002` only. The tree also contains `0003`–`0005` (avatar rewrites).
- Package name remains `tasbihtrack`. IndexedDB is still `tasbihtrack-cache`. Product UI says **1011 Tracker**.
- `PHASE2.md` still describes applying only `0001_init.sql`.

### B.2 Technology stack (installed versions)

| Layer | Choice | Installed |
| --- | --- | --- |
| Framework | Next.js App Router | 15.5.23 |
| UI | React / React DOM | 19.2.8 |
| Language | TypeScript (`strict`) | 5.9.3 |
| Styling | Tailwind CSS | 3.4.x |
| Database | Postgres via `pg` (Supabase pooled URL) | pg 8.23.0 |
| Auth | Custom username + bcryptjs + DB sessions | bcryptjs 2.4.3 |
| Validation | Zod | 3.25.76 |
| Offline | IndexedDB via `idb` | 8.x |
| Tests | Vitest + Testing Library + happy-dom | Vitest 2.1.9 |
| Hosting | Vercel (observed) | functions executed in `iad1` |
| PWA | `public/sw.js` cache `1011-v5` | production SW active |

Supabase is used as managed Postgres. The app does **not** use Supabase Auth, PostgREST, or Realtime. There is no `@supabase/*` dependency.

### B.3 Runtime shape

```
Browser (React client pages)
  ├─ AuthProvider → currentUserAction
  ├─ DataProvider → listTrackersAction + IndexedDB snapshot/queue
  └─ Service worker (production only)

Next.js server actions ("use server")
  ├─ Session cookie tt_sid (HttpOnly)
  ├─ requireUser() → sessions ⨝ users
  └─ Parameterized SQL via pg Pool (max 5)

Supabase Postgres
  users, sessions, login_attempts, trackers,
  progress_entries, tracker_events
```

Important implementation facts:

- There is **no** `middleware.ts` and **no** Route Handlers under `app/api`.
- `/` is a server page: valid session → redirect `/app/dashboard`.
- `/app/*` layout is a client component. Auth gating happens after JS loads.
- Root layout reads an appearance cookie and injects a pre-paint script.
- DB pool is a process global, `max: 5`, TLS verified with the bundled Supabase CA.

### B.4 Folder structure

| Path | Role |
| --- | --- |
| `app/` | Routes: welcome, dashboard, tracker, history, insights, profile, archive |
| `components/` | UI, auth, data, PWA, calendar, avatars, celebrations |
| `lib/server/` | DB, session, password, rate limit, server actions |
| `lib/cache/` | IndexedDB snapshot + offline write queue |
| `lib/calculations/` | Progress, pace, streaks, insights, milestones |
| `supabase/migrations/` | Schema `0001`–`0005` |
| `public/` | SW, manifest, icons, avatar PNGs |
| `scripts/` | DB test, SQL lint, avatar verify, PWA icons |

### B.5 Implemented / incomplete / leftover

**Implemented and present in production UI:** registration, sign-in, remember-me, profiles, avatars, dashboard, create/edit/pause/archive/delete goals, add/edit/delete progress, history, calendar, insights, streaks, milestones/celebrations, appearance, PWA install, offline read cache, offline add-progress queue, backup export/import, Phase-1 local import, change password, delete account.

**Partially implemented:** multi-device sync (refresh on focus/reconnect, no realtime), offline (writes only for new progress), archive (completed goals also appear on dashboard), pin/reorder (server action exists; no dashboard reorder UI found).

**Not implemented:** password recovery, email, admin/owner console, automated backups in-repo, CI, CSP, pagination of history.

**Leftover / duplicated:** TasbihTrack names in package, cache DB, comments; `deleted_at` columns unused because deletes are hard deletes; `listAccounts()` stub returns `[]`; PHASE2 “not built yet” list is stale.

---

## C. Existing feature inventory

Classification is from source, production public pages, and local tests. Authenticated flows were **not** live-exercised (no local env, no authorized test login). Those rows are marked with the evidence used.

| Feature | Status | Evidence |
| --- | --- | --- |
| Authentication — sign in | Working (code + public UI) | Production `/` renders username/password, Remember me, Sign In. `loginAction` looks up `username_normalized`, bcrypt-compares, creates session. |
| Registration | Working (code + public UI) | Production Create account collects first/last name, gender, username, password. `registerAction` inserts user + session in one transaction. |
| Password change | Working (code) | Profile dialog → `changePasswordAction`; revokes other sessions. |
| Password recovery | **Not implemented** | No `forgot` / `recover` / `reset` matches in repo. Sign-in form has no recovery link. |
| User profiles | Working (code) | `first_name`, `last_name`, `gender`, `avatar_config`. Complete-profile dialog for legacy null profiles. |
| Avatars | Working (code + assets) | 56 PNGs, 2.38 MB. `npm run avatars:verify` OK. Gender-curated Karim / Kulthum. |
| Dashboard | Working (code) | Client page over `useData()`. Today summary, active/paused/completed cards, archive link. Production unauthenticated visit shows “Preparing your journey…” then `/`. |
| Dhikr trackers and goals | Working (code) | Create/edit/pause/resume/complete/reopen/archive/restore/delete. Client UUID idempotency on create. |
| Progress entry | Working (code) | Add sheet sends client date + UUID. Server `FOR UPDATE` + `ON CONFLICT DO NOTHING`. Optimistic UI. |
| Edit / delete entry | Partially working | Amount/date/note can change. Update path does **not** recompute completion or milestones. |
| Calendar and history | Working (code) | History timeline + calendar; tracker detail Calendar tab. History renders the full entry list with no pagination. |
| Milestones and streaks | Working (code) | 25/50/75/100 events with unique index. Insights shows current streak. Celebration context exists. |
| Insights | Working (code) | Today / week / lifetime KPIs, range chart, weekly comparison, streak, per-goal bars. |
| Offline read | Working (code) | Per-user IndexedDB snapshot painted before network reload. |
| Offline write | Partially working | Queue covers **new progress only**. Create/edit tracker, edit/delete entry require network (delete is optimistic then reloads on failure). After 5 failed flush attempts an item is dropped. |
| Multi-device sync | Partially working | Cloud is source of truth. Refresh on visibility/online. No realtime. Last writer wins; no conflict UI. |
| PWA installation | Working (public) | Manifest 200, name `1011 Tracker`, `start_url` `/app/dashboard`. Production SW controlling the page. Install button + iOS sheet in Profile. |
| Responsive layouts | Partially working | Mobile bottom nav, desktop side rail at `lg`. On a 390×844 viewport the Sign In submit sits below the first screen; Create account is longer. |
| Settings / appearance | Working (code) | Color theme, UI style, color mode; cookie + `users.preferences`. |
| Backup / restore | Partially working | Export/import JSON v2. Restore **replaces** trackers/entries and does **not** restore journey events. |
| Archive | Working (code) | `/app/archive` lists completed + archived, with search when >3. |
| Phase-1 local import | Working (code) | Same-username IndexedDB import, advisory lock, one-shot flag. |
| Account deletion | Working (code) | Password confirm, cascade delete, local snapshot/queue purge. |

---

## D. Performance baseline with evidence

Measurements were taken on 27 Dec 2026 from this Windows machine against production public URLs, plus a local production build. Authenticated API timings were not collected. No load test was run.

### D.1 Measured — production HTTP (unauthenticated)

`x-vercel-id` format observed: `bom1::iad1::…` on `/` and `/app/dashboard`. First token is the edge that accepted the request (Mumbai). Second token is the function region (US East, `iad1`). Static assets used a single-region id and `x-vercel-cache: HIT` after warm-up.

| Request | Sample | Status | Time | Notes |
| --- | --- | --- | --- | --- |
| `GET /` first | 1 | 200 | **771 ms** | `x-vercel-cache: MISS`, HTML 29,856 bytes, `cache-control: private, no-store` |
| `GET /` warm | 3 | 200 | 560 / 576 / **305 ms** | Still `MISS` (dynamic session check) |
| `GET /app/dashboard` first | 1 | 200 | **368 ms** | HTML 20,309 bytes; no server session gate |
| `GET /app/dashboard` warm | 3 | 200 | 300 / 279 / **276 ms** | Still `MISS` |
| `GET /manifest.webmanifest` | 1 | 200 | 530 ms | 1,320 bytes |
| `GET /sw.js` | 1 | 200 | 313 ms | `Cache-Control: no-cache, no-store` as configured |

Browser navigation (service worker already controlling, warm cache):

| Page | TTFB | FCP | Load | HTML decoded |
| --- | --- | --- | --- | --- |
| `/` | 349 ms | 404 ms | 405 ms | 29,856 |
| `/app/dashboard` then client redirect to `/` | 277 ms | 320 ms | 317 ms | 20,309 |

Unauthenticated dashboard sequence observed in the browser:

1. HTML for `/app/dashboard` (FCP ~320 ms) showing “Preparing your journey…”.
2. Fetch `/app/dashboard` ~270 ms.
3. RSC fetch `/?_rsc=…` ~254 ms.
4. Client replace to `/`.

That is the PWA `start_url` path when the session is missing or expired.

### D.2 Measured — JavaScript and CSS weight

Local `next build` (gzipped First Load JS, Next’s own metric):

| Route | First Load JS |
| --- | --- |
| Shared | 103 kB |
| `/` | 159 kB |
| `/app/insights` | 122 kB |
| `/app/archive` | 124 kB |
| `/app/profile` | 187 kB |
| `/app/history` | 208 kB |
| `/app/dashboard` | **226 kB** |
| `/app/tracker/[id]` | **227 kB** |

Production uncompressed / gzip samples:

| Asset | Uncompressed | Gzip |
| --- | --- | --- |
| `255-87552e6e05b8e3aa.js` | 173,687 | 47,060 |
| `4bd1b696-c023c6e3521b1417.js` | 173,019 | 54,862 |
| `555-2e5adf9357b60bf7.js` | 116,587 | 38,577 |
| `372-49a25df6b0ee8394.js` (dashboard) | 99,745 | 31,261 |
| App layout chunk | 36,040 | 12,597 |
| CSS | 64,821 | 12,340 |
| Dashboard JS total (browser decoded) | **~807 kB** | — |
| Landing JS total (browser decoded) | **~542 kB** | — |

Static `/_next/static/*` responses are `Cache-Control: public, max-age=31536000, immutable` and gzip-encoded. That part of the pipeline is healthy.

### D.3 Measured — local validation environment

| Check | Result |
| --- | --- |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass (no warnings) |
| `npm run lint:sql` | Pass (`0001`–`0005`) |
| `npm run avatars:verify` | Pass — 56 PNGs, 2.38 MB |
| `npm run build` | Pass — all routes dynamic (`ƒ`) |
| `npm test` | **1 failed / 235 passed** (236) |
| `npm run db:test` | **Not run** — no `.env.local`, no `POSTGRES_URL` |

Build compiled in 20.5 s on this machine after `npm install`.

### D.4 Not measured (explicit gaps)

These remain hypotheses until an authorized test account and a non-production database are available:

- Login / register latency (bcrypt cost 12).
- Authenticated dashboard time-to-data.
- Add-progress round trip.
- Tracker detail and Journey tab (`trackerEventsAction`).
- Real-device mobile INP / tap latency.
- Supabase query time and RLS overhead (app role bypasses RLS).
- Cold start after function idle (first `/` at 771 ms is consistent with cold+DB, but idle state was unknown).
- Production Postgres row counts and `EXPLAIN` plans.

---

## E. Identified bottlenecks and root causes

Each item is tagged **Measured**, **Code-evidenced**, or **Hypothesis**.

### E.1 Cross-region function placement — Measured

HTML for dynamic pages is generated in `iad1` while this client hit `bom1`. Users in India (the product’s likely region) pay Mumbai→US East on every document and every server action. Static assets can be cached at the edge; session checks and `listTrackersAction` cannot.

**Root cause:** no `regions` pin in repo; Vercel defaulted functions to `iad1`. Supabase region was not visible without credentials.

**Impact:** high for every authenticated interaction.  
**Fix direction:** colocate Vercel functions with the Supabase region (likely `bom1` if the DB is Mumbai — **must be confirmed**).

### E.2 Auth and data waterfall — Code-evidenced

Dashboard load path:

1. Download ~226 kB gzip JS.
2. `AuthProvider` → `currentUserAction` → `getCurrentUser` (session join + async `last_seen_at` update).
3. Only then `DataProvider` → `listTrackersAction` → `requireUser()` again + two queries.
4. Optional queue flush, then another full list reload.

Welcome `/` already queried the session on the server. The client repeats it.

**Impact:** high. Several serial RTTs, each amplified by E.1.

### E.3 Full-history list on every sync — Code-evidenced

```20:39:lib/server/actions/tracker-actions.ts
export async function listTrackersAction(): Promise<ListResult> {
  const user = await requireUser();
  const [t, e] = await Promise.all([
    query<TrackerRow>(
      `select * from trackers
        where user_id = $1 and deleted_at is null
        order by is_pinned desc, sort_order asc, created_at asc`,
      [user.id],
    ),
    query<EntryRow>(
      `select * from progress_entries
        where user_id = $1 and deleted_at is null
        order by entry_date desc, created_at desc`,
      [user.id],
    ),
  ]);
```

Indexes exist for `(user_id, entry_date)` and `(user_id, tracker_id)`. The query shape is reasonable **today**. Cost grows linearly with years of Dhikr entries. History renders every entry. Each `TrackerCard` rescans the full `entries` array (`computeTrackerStats`, `computePace`, `computeTodayTarget`).

**Impact:** medium now, high over long-term use.  
**Hypothesis:** with 4–5 users this is still small in SQL time; the larger cost is payload + client recompute after the region hop.

### E.4 Session lookup writes on read — Code-evidenced

`getCurrentUser` selects the session, then fires `update sessions set last_seen_at = now()`. Every server action calls `requireUser()`. A dashboard visit can mean several session reads and writes.

Also: the session query selects `u.password_hash` and then drops it. Wasteful, not a client leak.

### E.5 bcryptjs cost 12 — Hypothesis (unmeasured)

`bcryptjs` is pure JS. Cost 12 is intentionally slow. On a cold `iad1` isolate this can dominate login. Native `bcrypt` or a modest cost review should wait for a measured login timing.

### E.6 Client-only authenticated shell — Measured + code

`/app/layout.tsx` is `"use client"`. Unauthenticated users receive the shell, a loading state, then a redirect. There is no middleware. Combined with PWA `start_url: /app/dashboard`, expired sessions always pay this detour.

### E.7 React work on the dashboard — Code-evidenced

`TrackerCard` is not memoized. It receives the full entries array. Motion entrance animations run on header, cards, and progress bars. Insights recomputes several series from all entries. For a handful of goals this is acceptable; it becomes visible as history grows.

Reload throttle (2 s) and in-flight coalescing already exist — good. Visibility + online can still retrigger list + flush.

### E.8 Offline flush is serial — Code-evidenced

`flushQueue` awaits `createEntry` one item at a time, then `reload({ force: true })`. Fine for a few queued taps; slower after a long offline session.

### E.9 Service worker — Code-evidenced, partially measured

- Production SW **was** controlling the page.
- Navigations: network-first, cache fallback.
- Static assets: cache-first.
- Authenticated JSON is not written by the default handler (POST server actions are ignored).
- Install precaches `/app/dashboard` HTML. That HTML is a generic client shell, so cross-account HTML leakage is unlikely; stale shell after deploys is the real SW risk, mitigated by `1011-v5` and `skipWaiting`.

### E.10 What is unlikely to be the main cause

- Missing tracker/entry indexes in `0001_init.sql` — the useful indexes are present.
- RLS overhead on app queries — the pooled `postgres` role is documented as `BYPASSRLS`. RLS exists to shut PostgREST.
- CSS size — 12 kB gzip.
- Avatar payload on first dashboard paint — one PNG, cache-first after first use.

---

## F. Authentication architecture

### F.1 Model

Custom auth. **Not** Supabase Auth. **No** synthetic emails. **No** email column.

| Concern | Implementation |
| --- | --- |
| Identifier | Username, 3–20 chars, `[a-z0-9_]`, stored raw + `username_normalized` unique |
| User id | UUID `users.id` |
| Secret | `password_hash` bcrypt cost 12 |
| Session | 32-byte token in cookie `tt_sid`; DB stores `HMAC-SHA256(SESSION_SECRET, token)` |
| Cookie | HttpOnly, SameSite=Lax, Secure in production |
| Remember me ON | Persistent cookie, 60-day server expiry |
| Remember me OFF | Session cookie, 1-day server expiry |
| Logout | Delete session row + cookie |
| Password change | Verify current, hash new, keep current session, delete others |
| Delete account | Verify password, `DELETE FROM users` (cascade) |
| Throttle | 8 failed logins / 15 min / username |

Registration collects first name, optional last name, gender, username, password. Profile fields live on `users`, not a separate profiles table.

### F.2 Session resolution

`getCurrentUser` joins `sessions` to `users` where hash matches and `expires_at > now()`. Missing/expired cookie → null. `/` redirects signed-in users to the dashboard. `/app` redirects signed-out users only after client `currentUserAction`.

### F.3 What recovery can rely on

- Stable `users.id` already owns trackers, entries, events, sessions.
- Password reset can update `password_hash` only.
- Existing `destroyAllOtherSessions` can sign out other devices after recovery.
- Username is the only public handle users know.

### F.4 Current recovery limitation

If a user forgets the password, the only options today are: remember it, or lose access. The owner cannot reset a password through the app. Direct SQL updates would work but are unsafe as an operating procedure (hash handling, session revocation, audit).

---

## G. Recommended password recovery approach

Constraint: 4–5 close-circle users, no known/verified email, identity and history must stay unchanged.

### G.1 Recommended: owner-assisted, hashed, single-use code

Simplest architecture that fits the current system:

1. User opens **Forgot password**, enters username. Server always returns the same generic message (no account enumeration).
2. Server records a recovery **request** (username, time, coarse client info). Rate-limit requests per username and per IP.
3. Owner independently verifies the person (already knows the 4–5 users).
4. Owner generates a recovery code with a small owner-only tool (script or later a locked owner page). Code is shown **once**.
5. Server stores only `HMAC-SHA256(SESSION_SECRET, code)` plus `user_id`, expiry (15–30 minutes), attempt counter, used flag.
6. User submits username + code + new password.
7. Server verifies hash, expiry, unused, attempt limit; writes new bcrypt hash; marks code used; deletes **all** sessions; user signs in with the new password.
8. `users.id` and every tracker/entry/event stay as they are.

Properties:

- Recovery secrets never stored in plaintext.
- Codes are short-lived and single-use.
- Failed redeem attempts are capped (e.g. 5) then the code is dead.
- Request endpoint is throttled so strangers cannot spam the owner.
- No email vendor, no Supabase Auth migration, no username change.

Owner tool options, simplest first:

| Option | Fit | Notes |
| --- | --- | --- |
| **A. Owner CLI / one-shot script using `POSTGRES_URL`** | Best first step | No new public surface. Owner runs it on a trusted machine. |
| B. Owner page gated by a long `OWNER_RECOVERY_SECRET` | Good second step | Convenient, but a new secret and UI to protect. |
| C. Owner sets a temporary password | Simpler UX, weaker | Owner knows a working password until the user changes it. |

Recommend **A** for the first recovery release, then B if the owner wants a UI.

### G.2 Alternatives considered

| Alternative | Why not first |
| --- | --- |
| Add email + magic links | Users have no verified email; collection + verification is a product change. |
| Migrate to Supabase Auth | New identity system, synthetic emails, session rewrite, high risk to existing hashes/ids. |
| SMS OTP | Cost, phone collection, more moving parts than 4–5 users need. |
| Security questions | Weak, guessable in a close circle. |
| Owner logs in as the user | Breaks accountability; unnecessary if password can be reset. |

### G.3 Implementation notes (do not build yet)

- New table `password_recovery_tokens` (or reuse a dedicated table): `id`, `user_id`, `code_hash`, `expires_at`, `used_at`, `attempt_count`, `created_at`.
- Do not put codes in logs.
- Reuse `passwordSchema` and `hashPassword`.
- After success, `delete from sessions where user_id = $1`.
- Keep login throttle separate from recovery throttle.

---

## H. Security and data integrity findings

Secrets, hashes, tokens, and production rows are omitted on purpose.

### H.1 Strengths

- Browser has no DB credentials.
- Passwords stored only as bcrypt hashes.
- Session tokens stored only as HMAC hashes.
- Queries are parameterized.
- Mutations take `user_id` from the session, not the client.
- Tracker/entry/event reads and writes generally include `user_id`.
- Composite FKs keep entries/events on the same owner as the tracker.
- RLS enabled with **zero** policies; `anon` / `authenticated` revoked.
- TLS to Postgres fails closed if the CA is missing.
- Security headers present on production: `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy, HSTS.
- `.env*` is gitignored; `.env.example` has empty placeholders.
- Backup export omits password hashes and session material.
- Offline queue is keyed by `userId`; account switch does not flush another user’s queue.
- Create tracker / create entry accept client UUIDs for idempotency.
- Create entry locks the tracker row `FOR UPDATE`.

### H.2 Issues and gaps

| ID | Severity | Finding |
| --- | --- | --- |
| S1 | High | No password recovery. Lost password = locked account. |
| S2 | High | No server middleware. `/app/*` HTML is public; data still requires a session, but the gate is client-side. |
| S3 | Medium | Login throttle is per username only. Eight failures lock that username for 15 minutes (account lockout DoS). No IP throttle. |
| S4 | Medium | Registration is unthrottled. Fine for a private circle; easy to abuse if the URL is public (it is). |
| S5 | Medium | Password minimum is 6 characters. |
| S6 | Medium | `changePasswordAction` has no attempt throttle. |
| S7 | Medium | No Content-Security-Policy (explicitly deferred in `next.config.mjs`). |
| S8 | Medium | `updateEntryAction` can change amounts without recomputing completion/milestones. Totals can disagree with `trackers.status`. |
| S9 | Medium | Backup restore deletes current trackers (cascade entries/events) and does not restore journey events. |
| S10 | Low | Soft-delete columns exist; deletes are hard deletes. Dead schema, not a leak. |
| S11 | Low | Some SQL omits `user_id` after an earlier ownership check (`select * from trackers where id = $1`, entry sum by `tracker_id` only). Composite FKs reduce impact; predicates should still be complete. |
| S12 | Low | `getCurrentUser` loads `password_hash` into server memory unnecessarily. |
| S13 | Medium | `todayLocalKey()` uses the **server** local timezone. Starting progress on create-tracker uses that date. Add-progress sends the **browser** date. If functions run in `iad1` (US), a user in India just after local midnight can get a UTC/US “today” for starting progress. |
| S14 | Medium | Offline queue drops an item after 5 failures — possible silent loss if the tracker was not actually gone. |
| S15 | Info | Last commit 20 Aug 2026. Production is live; repo has been idle ~4 months. Confirm production deploy matches `69e3575`. |
| S16 | Medium | `npm audit`: 22 findings (6 critical, 5 high, 11 moderate). Most critical/high are **dev** (`vitest`/`vite`). Production-relevant: **zod &lt; 4.6.6** (GHSA-mrhx-c7xc-m3w5, oversized collection DoS). Direct `zod` is 3.25.76. |

### H.3 Data model (integrity)

- `users` 1—N `sessions`, `trackers`
- `trackers` 1—N `progress_entries`, `tracker_events` with composite `(id, user_id)`
- `entry_date` is a SQL `DATE` (no UTC drift at rest)
- Milestone uniqueness: `(tracker_id, percent, targetAtTime)`
- `login_attempts` is a throttle log, cleaned after 2 days

Concurrent creates of the same client UUID are safe. Two different UUIDs for two taps create two entries — the add sheet mints one UUID per open and disables submit while pending.

There is no optimistic-lock/`updated_at` check on tracker edits. Two devices can overwrite fields.

### H.4 Backup and recovery (ops)

In-app: per-user JSON export/import.  
Platform: Supabase backups depend on the project plan — **not verified** (no dashboard access).  
Repo: no automated dump script.  
Recommendation: owner exports each account once before Phase 2, and confirms Supabase PITR/daily backups.

### H.5 RLS

App queries do not rely on RLS. Overhead is not on the hot path. The remaining RLS job is blocking PostgREST. That posture is sound if grants stay revoked. Live grant state was not queried.

---

## I. Existing test and build status

### I.1 Results

| Command | Result |
| --- | --- |
| `npm test` | 25 files passed, 1 failed. 235 / 236 tests passed. |
| Failed test | `lib/calculations/pace.test.ts` → `weeklyComparison` “returns diff when both weeks have entries” |
| Cause | Test uses `today - 8 days` as “last week”. Weeks start Sunday. **Today is Sunday 27 Dec 2026**, so 8 days ago is Saturday of the week before last. Production `weeklyComparison` itself is consistent; the test is calendar-flaky. |
| `npm run lint` | Pass |
| `npm run typecheck` | Pass |
| `npm run lint:sql` | Pass |
| `npm run build` | Pass |
| `npm run db:test` | Skipped (no DB URL) |

### I.2 Coverage gaps

Present tests cover calculations, backup schema, avatar invariants, SW source contracts, queue isolation contracts, a few components.

Missing:

- Server action integration tests (auth, entries, isolation)
- Session/cookie tests
- Rate-limit tests
- Offline flush / conflict tests against a real IDB + server
- E2E of critical journeys
- Visual/mobile regression
- CI to run the suite on Sunday and other weekdays

### I.3 Critical journeys

| Journey | Verified? |
| --- | --- |
| Open production welcome | Yes — Sign in and Create account render |
| Unauthenticated `/app/dashboard` | Yes — loading shell, then redirect `/` |
| PWA manifest + SW | Yes — 200, SW controlling |
| Register / login / add progress / sync | **No** — no local DB, no authorized test account |
| Password recovery | N/A — not implemented |

---

## J. Prioritized enhancement roadmap

Estimates assume one engineer familiar with the repo. Risk is to user data and availability.

### J.1 Critical — immediate attention

| ID | Item | User impact | Severity | Complexity | Risk | Time | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | Confirm Vercel function region vs Supabase region; colocate | High | High | Low | Low | 0.5 d | Owner Vercel/Supabase access |
| C2 | Owner-assisted password recovery (design G) | High | High | Medium | Medium | 2–4 d | C1 optional; migration approval |
| C3 | Export every production account + confirm DB backups | High | High | Low | Low | 0.5 d | Owner login |
| C4 | Fix Sunday-flaky week test; add CI | Medium | Medium | Low | Low | 0.5 d | None |

### J.2 High-impact performance

| ID | Item | User impact | Severity | Complexity | Risk | Time | Depends on |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Pin functions to DB region | High | High | Low | Low | 0.5 d | C1 |
| P2 | Server-gate `/app/*`; stop client auth flash | High | Medium | Medium | Low | 1 d | None |
| P3 | Deduplicate session lookups; stop selecting `password_hash`; sample `last_seen_at` | Medium | Medium | Low | Low | 0.5–1 d | None |
| P4 | Return dashboard aggregates; lazy-load full history | High | High | Medium | Medium | 2–3 d | Careful cache invalidation |
| P5 | Measure login + add-progress with a test account after P1 | High | Medium | Low | Low | 0.5 d | Test account |
| P6 | Memoize tracker stats; avoid per-card full scans | Medium | Medium | Low | Low | 1 d | None |

### J.3 Low-risk quick wins

| ID | Item | Time |
| --- | --- | --- |
| Q1 | Add README with stack, env, production URL, recovery status | 0.5 d |
| Q2 | Update `PHASE2.md` / release checklist for `0003`–`0005` and offline queue | 0.5 d |
| Q3 | Raise password minimum; throttle register + change-password | 0.5 d |
| Q4 | Use client-provided local date for starting progress | 0.5 d |
| Q5 | Recompute completion after entry edit/delete | 1 d |
| Q6 | Do not drop offline queue items without a user-visible error | 0.5 d |
| Q7 | Restore journey events on backup import, or document the loss | 1 d |

### J.4 Authentication recovery

Covered by C2. Do not start until the owner approves G.1.

### J.5 UX

- Keep Sign In submit above the fold on small phones.
- Recovery link on the sign-in form.
- History pagination / virtualization.
- Clearer offline “pending / failed” states.
- Optional reorder UI (server already supports `sort_order`).

### J.6 Potential new features (after stability)

- Reminders / daily target notifications
- Home-screen quick add
- Shared family goal (only if isolation rules stay strict)
- Richer yearly review

### J.7 Architecture

- Keep custom auth; do not migrate to Supabase Auth for recovery.
- Add `middleware` for session redirects.
- Consider splitting read models: dashboard summary vs history pages.
- Pin runtime region in `vercel.json`.
- Add CI: test, lint, typecheck, build.

### J.8 Testing and deployment

1. Owner approves this report.
2. Create a dedicated non-production Supabase project **or** a clearly marked test user that is not a real family account.
3. Phase 2 PR: recovery + region pin + auth gate. No silent data rewrite.
4. Run checklist on iOS + Android + desktop.
5. Production deploy only after backup export.
6. Never load-test production.

---

## K. Risks and unresolved questions

1. **Supabase region** is unknown. Colocation cannot be finished until the owner confirms it.
2. **Production schema level** is unknown. Have `0003`–`0005` been applied?
3. **Does production match `69e3575`?** Last git push was 20 Aug 2026.
4. **Authorized test account** was not available. Authenticated performance is unmeasured.
5. **Entry volume per user** is unknown. Full-list cost may already be visible or still latent.
6. **Supabase backup/PITR** plan is unknown.
7. **Who is the recovery owner**, and how will identity be verified out of band?
8. **Should registration stay open** on a public URL?
9. **Timezone of starting progress** needs a one-line confirmation on production after 00:00 IST.
10. Live RLS grants and index presence were not queried (would require DB credentials).

---

## L. Recommended next development phase

**Phase 2 — Stabilize, recover, then speed up.** Stop here until the owner approves.

Suggested order:

1. Owner reads this report and answers section K.
2. Backup export + region confirmation (C1, C3).
3. Password recovery (C2) with a migration that adds a table only — no rewrite of `users.id` or history.
4. Performance pass: region pin, server auth gate, session dedupe (P1–P3).
5. Re-measure authenticated journeys on a test account.
6. Only then consider payload splitting (P4) and UX extras.

Preserve every existing username, password hash (until a user recovers), tracker, entry, and event.

---

## M. Overall development progress tracker

| Area | Status | Notes |
| --- | --- | --- |
| Phase 1 investigation | **Complete** | This document + HTML report |
| Owner review | Waiting | Gate before any implementation |
| Production region alignment | Not started | Measured `bom1` → `iad1` |
| Password recovery | Not started | Design in section G |
| Auth hardening | Not started | Throttle, password length, middleware |
| Performance pass | Not started | After measurement on test account |
| Data-integrity fixes | Not started | Entry edit vs completion; backup events |
| Test/CI repair | Not started | Sunday flake + no CI |
| Docs refresh | Not started | README missing; PHASE2 stale |
| Feature expansion | Deferred | After recovery + performance |

**Phase 1 completion gate:** investigation and reports only. Implementation waits for owner approval.
