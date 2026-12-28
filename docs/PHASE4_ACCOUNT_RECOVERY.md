# 1011 Tracker · Phase 4 account recovery

28 December 2026 · Local implementation · Synthetic accounts only

## Decision

**NO-GO for production.** The owner-assisted recovery flow is implemented and verified locally. Production still needs owner review of this report and the mobile screenshots, a verified production backup, an authorized production migration, owner UUID provisioning, and a later release authorization. This session did not access production, apply a production migration, provision a real owner, push, or deploy.

The public flow never reveals whether a username exists. The owner can issue a one-time 8-digit code from a phone after password reauthentication, authenticator verification, and an independent identity check. A successful reset keeps the same user UUID, trackers, progress, preferences, avatars and journey events, then returns the person to sign-in.

## Recovery and Git reconciliation

Checkout: `C:/Users/KIRAN/Documents/GitHub/TasbihTrack` on `main`, tracking `origin/main` at `https://github.com/yasirsd/TasbihTrack.git`. Starting HEAD, `origin/main` and `git ls-remote` were `abf9e4c6abc906b64a3c33ae216a6b3a6699005f`. One worktree. No stash. Inherited unstaged `tsconfig.tsbuildinfo` and nine `scripts/_phase3-*` probes were preserved and not staged.

The isolated cluster remained on `127.0.0.1:55432`. The development dataset was not reseeded. Local synthetic recovery accounts `recowner` and `recuser` were added for browser validation. Their credentials stayed in gitignored `.local` storage.

## Implemented architecture

Custom username/password authentication, bcrypt cost 12, HttpOnly `tt_sid` cookies and database sessions remain. Recovery is additive.

| Area | Implementation |
| --- | --- |
| Public request | `/recover` with username, generic confirmation, and a later code-entry path |
| Reset | `/recover/reset` with username, 8-digit code, new password and confirmation |
| Owner UI | Lazy-loaded Account Management on Profile, only for the configured owner UUID |
| Authorization | `TASBIHTRACK_APP_OWNER_USER_ID`. Missing or invalid values fail closed |
| Codes | `crypto.randomInt`, 8 digits with leading zeros, HMAC-SHA256 bound to user and request |
| Owner MFA | `otpauth` TOTP, AES-256-GCM secret storage, single-use emergency codes |
| Rate limits | Persistent `recovery_rate_events` rows, not in-memory counters |
| Secrets | Server-only `TASBIHTRACK_RECOVERY_SECRET` and `TASBIHTRACK_MFA_SECRET` |

Ordinary users never load the owner dashboard or authenticator libraries. Recovery pages send `Cache-Control: no-store`. The service worker still treats navigations as network-only, so `public/sw.js` was not bumped.

## Recovery workflow

1. A signed-out person opens Forgot password, enters a username, and submits Request Recovery.
2. The server always returns: “If an eligible account exists, your recovery request has been submitted. Contact the app owner privately to receive your recovery code.”
3. The person may later open `/recover/reset` without submitting another request.
4. The owner opens Profile, sees the pending count, independently verifies the person through a previously known contact, reauthenticates, and issues a code.
5. The code is shown once, with copy, native share, countdown, revoke and Done. Leaving the screen clears the displayed code.
6. The person enters the code and a new password. The server consumes the code, updates only the password hash, revokes sessions, and returns them to sign-in.

A repeated public request does not invalidate an already issued code. The ordinary recovery path cannot reset the configured owner account.

## Owner provisioning procedure

This procedure is for a later authorized production setup. It was not run against production.

1. Take and verify a production backup.
2. Apply `supabase/migrations/0006_account_recovery.sql` only after owner authorization.
3. Generate two independent 32+ byte secrets for `TASBIHTRACK_RECOVERY_SECRET` and `TASBIHTRACK_MFA_SECRET`. Store them only in the server environment. Never use `NEXT_PUBLIC_` names.
4. Read the existing owner account UUID from a private owner-operated query. Do not choose the first registered user, and do not authorize by username.
5. Set `TASBIHTRACK_APP_OWNER_USER_ID` to that UUID.
6. Deploy the application, sign in as the owner, enroll an authenticator, confirm a current TOTP, and store the eight emergency codes offline.
7. Confirm a non-owner Profile has no Account Management section.

If owner configuration is missing, owner actions fail closed and the public request path returns the generic confirmation without creating privileged work.

Local testing used an isolated synthetic owner. No real production owner was selected or modified.

## Emergency recovery procedure

If the owner loses the authenticator phone:

1. Sign in with the owner password.
2. Use one unused emergency code in place of the TOTP when issuing a recovery code or confirming a privileged action that accepts it.
3. Each emergency code is single-use and stored only as an HMAC digest.
4. After the phone is replaced, keep the remaining unused codes offline. Re-enrollment is a later owner-operated procedure and is not a public recovery path.

The ordinary Forgot password flow cannot bypass owner MFA or reset the owner password.

## Database migration summary

`supabase/migrations/0006_account_recovery.sql` is additive. It creates:

- `account_recovery_requests`
- `account_recovery_codes`
- `account_recovery_events`
- `owner_mfa`
- `owner_emergency_codes`
- `recovery_rate_events`

The migration adds foreign keys, open-request and active-code unique indexes, expiration indexes, RLS with zero policies, and Data API revokes. Existing users, sessions, trackers, entries and events are not rewritten.

`0001_init.sql` now treats both `duplicate_object` and `duplicate_table` as already-applied constraint errors so local re-apply stays safe.

Local `npm run db:dev` applies migrations `0001`–`0006`. Schema verification gained recovery checks. Empty databases report the recovery check as UNKNOWN.

## Security controls

- Generic public request and redeem errors
- No username enumeration
- Owner UUID from server configuration only
- Fresh owner password plus TOTP or emergency code before issuing a recovery code
- Identity confirmation checkbox; the request itself is not identity proof
- 15-minute single-use codes, five failed attempts, previous active codes revoked on reissue
- HMAC digests only; plaintext codes are not stored, logged, or placed in URLs
- Failed redeem attempts persist even when redemption is rejected
- Concurrent redemption is serialized with row locks
- Successful reset revokes every session for that user
- Rate limits: 3 requests per username per hour, 15 per source IP per hour, 10 failed redemptions per source IP per hour, 5 owner reauthentication failures per 15 minutes
- Source IP comes from server headers (`x-vercel-forwarded-for`, `x-real-ip`, then `x-forwarded-for`)
- Shared family networks can share the IP budget; username limits remain independent
- Recovery, MFA and owner dashboard responses are not cached
- Password reset is online-only and is never queued offline

## Mobile screenshots

Synthetic local screenshots only. No recovery codes, MFA secrets, emergency codes or family records are included.

| Screen | File |
| --- | --- |
| Sign-in with Forgot password at 320×568 | `docs/phase4-screenshots/phase4-signin-forgot-320.png` |
| Recovery request at 320×568 | `docs/phase4-screenshots/phase4-recover-320.png` |
| Recovery request at 360×800 | `docs/phase4-screenshots/phase4-recover-360.png` |
| Reset form at 320×568 | `docs/phase4-screenshots/phase4-reset-submit-320.png` |
| Recovery request in dark mode | `docs/phase4-screenshots/phase4-recover-dark-390.png` |
| Recovery request on tablet | `docs/phase4-screenshots/phase4-recover-tablet.png` |
| Ordinary Profile without Account Management | `docs/phase4-screenshots/phase4-user-profile-no-management-390.png` |
| Owner dashboard after a completed reset | `docs/phase4-screenshots/phase4-owner-dashboard-after-reset-390.png` |
| Reset success | `docs/phase4-screenshots/phase4-reset-success-390.png` |
| Preserved Dhikr history after reset | `docs/phase4-screenshots/phase4-history-preserved-390.png` |

Sign-in remains a compact card. Forgot password sits under Sign In. At 320×568 the form needs a short scroll, as the original sign-in already did once the keyboard and logo are present. No horizontal overflow was measured at 320.

## Test results

| Gate | Result |
| --- | --- |
| `npm test` | 312 passed, 40 files. Previous 296 remain. 16 recovery tests added |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. `/recover` 5.14 kB / 118 kB first load. `/recover/reset` 1.73 kB / 119 kB. Profile 14.1 kB / 189 kB |
| `db:verify` | Pass, including check 16. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` | Checks 1–6, 8, 9, 11 and 12 PASS. Check 7 WARNING because API roles are absent. Check 10 UNKNOWN |
| Summary fixture tests | Pass, including empty-database recovery UNKNOWN |
| Synthetic backup and isolated restore | Pass. Archive `1011-local-20261228-115555.dump.enc`. Restored local counts: users=5, trackers=39, entries=18317, events=290 |
| `npm audit --omit=dev` | 1 high Zod advisory, unchanged |
| `npm audit` | 17 findings: 9 moderate, 3 high, 5 critical. No unrelated upgrades |
| `npm run db:test` | Pre-existing local miss: the script reads `.env.local`, while this checkout uses `.env.development.local` |

Recovery tests cover unknown usernames, duplicate requests, owner exclusion, rate limits, non-owner dashboard refusal, MFA enrollment, code issue, history preservation, expiry, revoke, concurrent redemption, five failed attempts and dismiss.

## Browser validation evidence

Local Chrome against `http://localhost:3000`, synthetic accounts only:

1. `recuser` requested recovery and received the generic confirmation.
2. `recowner` opened Profile and saw Account Management with one pending request.
3. The owner confirmed independent identity verification.
4. The owner reauthenticated with password and an emergency code after authenticator enrollment.
5. A recovery code was issued and stored only in gitignored local storage. The code panel was not screenshotted.
6. `recuser` entered the code on `/recover/reset`.
7. The password reset succeeded and returned to sign-in.
8. The old password was rejected.
9. The new password signed in.
10. The previous session was rejected and redirected to `/`.
11. The synthetic “Keep history” goal remained at 11 / 100.
12. `recuser` Profile had no Account Management section.

Viewports checked: 320×568, 360×800, 390×844, 430×932, tablet and desktop. Dark mode was checked on the recovery screen.

## Performance comparison

Local production build, 3 samples, synthetic bench accounts. These are not production numbers.

| Measure | Phase 3 local | Phase 4 local |
| --- | --- | --- |
| Large dashboard decoded response | 65,118 bytes | 65,129 bytes |
| Large warm startup, 390×844 | 143 ms | 143 ms |
| Large throttled warm startup | 699 ms | 736 ms |
| Large progress visual feedback | 55 ms | 56 ms |
| Large throttled visual feedback | 119 ms | 110 ms |

No full-history download appeared on dashboard startup. History still transfers the full account when requested. Benchmark, payload breakdown, browser performance and offline PWA checks passed. The Phase 3 dataset guard now allows the three bench users plus the local `recowner` and `recuser` accounts.

## Backup and restore compatibility

Encrypted synthetic backup now includes the six recovery tables. Digests, ciphertext and rate-limit hashes are treated as secret material, the same as password hashes and session hashes.

A restore can revive previously active recovery codes, emergency codes and sessions from the archive. After any restoration:

1. Rotate `TASBIHTRACK_RECOVERY_SECRET` so restored code digests no longer match.
2. Rotate `TASBIHTRACK_MFA_SECRET` only if the owner will re-enroll; otherwise keep the same MFA secret so the restored authenticator ciphertext remains readable.
3. Revoke restored sessions if the restore is a security event.
4. Ask the owner to confirm Account Management still opens only for the configured UUID.

Do not restore into production or `tasbihtrack_dev`.

## Production deployment checklist

Stop here until the owner authorizes the next steps.

1. Review this report and the synthetic screenshots.
2. Take and independently restore a production backup.
3. Apply migration `0006` to production.
4. Set the three server-only recovery environment variables.
5. Provision the real owner UUID.
6. Deploy, confirm `bom1`, and enroll the owner authenticator on a phone.
7. Verify a non-owner cannot open Account Management.
8. Keep the previous production deployment as the rollback target.

## Application rollback procedure

If the application release must be reversed before recovery data matters:

1. Redeploy the previous production commit `abf9e4c6abc906b64a3c33ae216a6b3a6699005f`.
2. Leave the additive recovery tables in place. The previous application ignores them.
3. Remove the new environment variables only after the previous application is live.
4. Do not drop recovery tables during an emergency rollback.

If a recovery code was already issued, revoke it from Account Management or rotate `TASBIHTRACK_RECOVERY_SECRET` after rollback planning.

## Remaining limitations

- Production migration, owner provisioning, push and deploy are still unauthorized.
- Push notifications are outside this release.
- Owner MFA re-enrollment after a lost phone still depends on remaining emergency codes.
- Shared family networks share the IP rate-limit budget.
- The owner activity list can show sanitized events from deleted local test users.
- Large-account History still transfers the full account.
- The Zod advisory remains.
- `npm run db:test` still looks for `.env.local`.
- Installed-device certification remains outstanding.
- Group Tasbih is not started.

## Files changed

Schema and verification: `supabase/migrations/0006_account_recovery.sql`, `supabase/migrations/0001_init.sql`, `scripts/db-verify.mjs`, `docs/sql/verify-schema-readonly.sql`, `docs/sql/verify-schema-summary.sql`, `scripts/test-schema-summary.mjs`, `scripts/lib/backup-source.mjs`, `scripts/lib/backup-source.test.mjs`, `scripts/lib/local-db.mjs`.

Recovery services: `lib/recovery/*`, `lib/server/recovery-db.ts`, `lib/server/client-ip.ts`, `lib/server/actions/recovery-*.ts`, `lib/validation.ts`.

UI: `app/recover/*`, `components/recovery/*`, `components/profile/owner-account-*.tsx`, `components/auth/auth-form.tsx`, `app/app/profile/page.tsx`, `next.config.mjs`.

Tooling and docs: `package.json`, `package-lock.json`, `.env.example`, `scripts/setup-phase4-browser-accounts.mjs`, `scripts/apply-local-0006.mjs`, `scripts/lib/phase3-local.mjs`, this review, status, roadmap, AGENTS.md and Phase 2B environment notes.

## Local commits

1. `b859ab3` Add additive account recovery schema and local verification.
2. `190293d` Implement owner-assisted recovery, MFA, and persistent rate limits.
3. `1a436a3` Add mobile recovery screens and owner Account Management.
4. Review, status, screenshots and environment notes follow in the next local commit.

Nothing in this phase is pushed.

## Overall development progress

Phases 1–3D remain the production baseline at `abf9e4c`. Phase 4 is implemented locally. Phase 5 dependency work, Phase 6 Group Tasbih and installed-device certification remain open.

## GO / NO-GO

**NO-GO for production.** Local implementation, tests, browser validation, backup compatibility and performance comparison are complete enough for owner review. Production migration, real owner provisioning, push and deploy still require a new explicit authorization.
