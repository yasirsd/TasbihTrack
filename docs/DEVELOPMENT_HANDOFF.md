# 1011 Tracker · development handoff

1 January 2027 · For the next coding session on another computer

This file is the self-contained project brief. Previous chat history is not required.

## Original objectives

1011 Tracker is a mobile-first Islamic Dhikr, Tasbih and Durood PWA. Family members record real progress. The engineering priorities are identity, privacy, exact totals, durable offline writes, and a calm Clay interface. Group Tasbih is a later product, not part of the current personal tracker.

## Current architecture

- Next.js 15 App Router, React 19, TypeScript, Tailwind, Clay tokens.
- Custom username/password auth, bcrypt cost 12, HttpOnly `tt_sid` cookie, database sessions.
- Server actions in `lib/server/actions` use `pg` with strict CA validation and session-derived ownership.
- Dashboard totals come from packed daily rows. History and tracker detail use cursor pages of 50, ordered by `(entry_date DESC, created_at DESC, id DESC)`.
- Progress UUIDs are created on the client, stored in IndexedDB `write_queue` before the network call, and inserted with `ON CONFLICT (id) DO NOTHING`.
- Service worker caches only credential-free generic HTML. Personalized `/app` navigations are network-only. Current local worker: `1011-v13`. Production worker: `1011-v8`.
- `vercel.json` pins functions to `bom1`.
- Account recovery is owner-assisted and fails closed without `TASBIHTRACK_APP_OWNER_USER_ID`, `TASBIHTRACK_RECOVERY_SECRET` and `TASBIHTRACK_MFA_SECRET`.

## Completed phases

| Phase | State |
| --- | --- |
| 1–3D | Investigated, locally certified, production released at `abf9e4c` |
| 4 / 4A / 4B | Owner-assisted recovery, MFA replacement, local preflight. Production migration deferred |
| 5A / 5B | Dependency, logging, cookie, HSTS, password-length and CSP work |
| 5C / 5C.1 | UUID durability, paused/archived/deleted recovery, correction reopen, restore preview |
| 5D | Bounded History pages. Large-account first page about 14 KB |
| 5E | Startup reliability, mobile banner/pending-total fixes, History cursor precision, measurement corrections, local regression certification |

## Approved product decisions

- Keep the 6-character password minimum. Reject newly chosen passwords longer than 72 UTF-8 bytes. Existing longer passwords can still sign in.
- Ordinary users do not enroll in MFA. The public recovery path cannot reset the owner account.
- Restore is replace-only and blocked while unsynced writes remain.
- Paused goals accept intentional progress from tracker details. Archived goals reject new progress until restored.
- History improvements from Phase 5D must be preserved. No unbounded account download on History or tracker detail.
- Do not clear IndexedDB to fix sync. Retain failed writes and original UUIDs across logout and service-worker upgrades.

## Security and password policy

See [PHASE5B_SECURITY_REVIEW.md](PHASE5B_SECURITY_REVIEW.md) and [PHASE4_ACCOUNT_RECOVERY.md](PHASE4_ACCOUNT_RECOVERY.md). Secrets stay server-only. Recovery codes, MFA secrets and owner flags never go in `NEXT_PUBLIC_` variables, URLs, logs or the service-worker cache.

## Offline synchronization guarantees

A contribution is saved locally before the network attempt. The same UUID is reused on retry. Pending rows overlay History, dashboard, tracker details and Insights once. Confirmed server IDs are not counted twice. Account switch leaves the previous user's queue intact and hidden. Deleted-tracker writes stay recoverable.

## Performance

Phase 5E `bench_large` 390×844, n=30, local production build:

| Target | Result | Status |
| --- | --- | --- |
| Initial History ≤ 250 KB | 14,501 decoded bytes | PASS |
| Subsequent History page ≤ 100 KB | 14,501 decoded bytes | PASS |
| Dashboard decoded ≤ 75 KB | 65,216 bytes | PASS |
| Dashboard First Load JS ≤ 229 kB | 229,031 bytes | PASS |
| Warm startup ≤ 150 ms | 158.6 ms | MISS |
| Throttled warm startup ≤ 600 ms | 739.1 ms | MISS |
| Visual feedback ≤ 50 ms | 30.8 ms | PASS |
| Throttled visual ≤ 100 ms | 114.2 ms | MISS |
| End-to-end add ≤ 100 ms | 94.9 ms | PASS |
| Throttled end-to-end add ≤ 450 ms | 480.3 ms | MISS |

Details are in [PHASE5E_REGRESSION_CERTIFICATION.md](PHASE5E_REGRESSION_CERTIFICATION.md).

## Known limitations

- Four timing targets remain misses.
- Dashboard skeletons wait for the dashboard reload even when a cache exists.
- `npm run db:dev` is Windows-only.
- Installed-device certification is outstanding.
- Production schema is still `0001`–`0005`.

## Pending production migrations

Not authorized. When a later release is approved, production must move through `0006_account_recovery.sql`, `0007_owner_mfa_replacement.sql` and `0008_progress_lifecycle.sql` after a fresh encrypted production backup. Follow [PHASE4B_PRODUCTION_MIGRATION_GUIDE.md](PHASE4B_PRODUCTION_MIGRATION_GUIDE.md) and add `0008` after `0007`. Do not deploy the newer application before those migrations are verified.

## Production rollback reference

- Production commit: `abf9e4c6abc906b64a3c33ae216a6b3a6699005f`
- GitHub production deployment: `8895923588`
- Live URL: `https://tasbih-track.vercel.app/`
- Live service worker at last check: `1011-v8`

GitHub `main` is the production branch. Development history is synchronized on `development/phase5-sync`.

## Group Tasbih requirements

Every registered user can create reusable private groups. Plan owner, admin and member roles, private invitations, multiple dated goals, equal or custom allocations and open contribution mode. Keep personal history private. Require consent for admin-assisted entries, idempotent concurrent submissions and automatic reconciliation. Show individual and group progress with mobile Clay UI, milestones, confetti and opt-in WhatsApp sharing. No group schema or actions have been added. Do not start implementation without owner approval.

## Exact next development milestone

1. On the new computer, follow [NEW_COMPUTER_SETUP.md](NEW_COMPUTER_SETUP.md) and check out `development/phase5-sync`.
2. Confirm local gates still pass.
3. Ask the owner whether to continue personal-tracker follow-ups or to authorize Group Tasbih design.

Personal-tracker follow-ups, if chosen: installed-device checks, dashboard-reload timeout, and the four remaining timing misses without weakening measurement definitions.

Production release remains a separate authorized task. Do not push `main`, deploy, or migrate production from this handoff.
