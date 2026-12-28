# 1011 Tracker · Phase 4A account recovery review

28 December 2026 · Local refinement and release-readiness review · Synthetic accounts only

## Decision

**NO-GO for production.** Phase 4A is complete locally and ready for owner review. Every result below was verified on the isolated local database and a local production build. Production migration, real owner provisioning, Vercel environment changes, Git push and deployment remain unauthorized.

Option B remains the accepted architecture. This phase adds owner authenticator replacement, expands recovery security checks, refines Account Management and the public recovery screens, and confirms backup compatibility before and after the recovery schema.

## Recovery and Git reconciliation

Checkout: `C:/Users/KIRAN/Documents/GitHub/TasbihTrack` on `main`, tracking `origin/main` at `https://github.com/yasirsd/TasbihTrack.git`. Phase 4A started at `57a351e`. `origin/main` and `git ls-remote` remain `abf9e4c6abc906b64a3c33ae216a6b3a6699005f`. One worktree. No stash. Inherited `tsconfig.tsbuildinfo` and scratch probes were preserved and not staged.

The isolated cluster remained on `127.0.0.1:55432`. The development dataset was not reseeded.

## Architecture

Custom username/password authentication, bcrypt cost 12, HttpOnly `tt_sid` cookies and database sessions remain. Recovery is additive.

| Area | Implementation |
| --- | --- |
| Public request | `/recover` with username, generic confirmation, and a later code-entry path |
| Reset | `/recover/reset` with username, 8-digit code, new password and confirmation |
| Owner UI | Lazy-loaded Account Management on Profile, only for the configured owner UUID |
| Authorization | `TASBIHTRACK_APP_OWNER_USER_ID`. Missing or invalid values fail closed |
| Codes | `crypto.randomInt`, 8 digits with leading zeros, HMAC-SHA256 bound to user and request |
| Owner MFA | `otpauth` TOTP, AES-256-GCM secret storage, single-use emergency codes |
| Replacement | Pending replacement secret stored separately until the new authenticator is confirmed |
| Rate limits | Persistent `recovery_rate_events` rows |
| Secrets | Server-only `TASBIHTRACK_RECOVERY_SECRET` and `TASBIHTRACK_MFA_SECRET` |

Ordinary users never load the owner dashboard or authenticator libraries. Recovery pages send `Cache-Control: no-store`. The service worker treats navigations as network-only.

## Owner authenticator replacement

1. The owner signs in and opens Account Management.
2. Replace authenticator requires the current owner password and one unused emergency code. A TOTP code cannot start this flow.
3. The emergency code is consumed when replacement starts. The new authenticator secret is stored encrypted in `owner_mfa.replacement_secret_ciphertext`. The previous authenticator stays active.
4. On the same phone, Open in authenticator launches the `otpauth` setup link. The setup key is also shown for manual entry.
5. The owner confirms a current code from the new authenticator.
6. Confirmation replaces the active secret, clears the pending replacement, deletes every previous emergency code, and issues eight new emergency codes.
7. The new emergency codes are shown once and cleared when the owner confirms they were saved.

If the page is reloaded during replacement, the owner can continue with the owner password without consuming another emergency code. Cancelling replacement discards the pending secret and leaves the previous authenticator in place. The emergency code used to start replacement is not restored.

The confirmation code is recorded as used, so the next authenticator code for issuing a recovery code must come from a later 30-second step.

## Complete owner lockout

There is no public owner password recovery, master password, hardcoded credential or MFA bypass. If the owner loses both the authenticator and every emergency code, recovery is a private operational procedure performed by the application owner through the database console.

1. Confirm the person operating the console is the application owner through the existing hosting and database account controls.
2. Take and verify a backup before changing anything.
3. Identify the owner row only by the configured `TASBIHTRACK_APP_OWNER_USER_ID`.
4. In one transaction, delete that owner's `owner_emergency_codes` and `owner_mfa` rows, revoke that owner's sessions, and revoke any active recovery codes.
5. Rotate `TASBIHTRACK_RECOVERY_SECRET` and `TASBIHTRACK_MFA_SECRET` in the server environment.
6. If the owner password is also lost, set a new bcrypt cost-12 hash for that same UUID through the private console. Do not create a replacement user.
7. Sign in as the owner, enroll a new authenticator, and store the new emergency codes offline.

This procedure was not run against production.

## Security verification matrix

Synthetic accounts on the isolated local database. TOTP issuance and emergency-code fallback were verified separately.

| Check | Result |
| --- | --- |
| Normal TOTP issuance | Pass |
| Emergency-code fallback issuance | Pass |
| Incorrect authenticator code | Rejected |
| Expired authenticator code | Rejected |
| TOTP replay | Rejected |
| Single-use emergency codes | Reuse rejected |
| Concurrent emergency-code use | One success |
| Recovery code expiry | Rejected |
| Recovery code revocation | Rejected |
| Recovery code reissue | Previous code invalidated |
| Concurrent redemption | One success |
| Persistent rate limits | Pass across failed owner reauthentication and repeated requests |
| Server-side owner authorization | Non-owner dashboard, issue, dismiss, revoke and replacement refused |
| Absent owner configuration | Public request stays generic; owner actions fail closed |
| Session invalidation after reset | All sessions for that user removed |
| User UUID and existing data | UUID, username, trackers and progress preserved |
| Pending offline writes after reset | Recovery does not clear the write queue |
| Cross-account offline sync | Queue reads stay scoped by `by_user` |
| Uncached recovery responses | `/recover` and `/recover/:path*` send `no-store` |
| Authenticator replacement | Old secret remains until confirmation; old TOTP fails afterward |

Offline queue behavior was checked through the recovery source contract and the existing queue-isolation tests. The offline PWA check also passed.

## Plaintext recovery-code handling

The earlier report's mention of a recovery code stored in gitignored local storage referred to the Phase 4 browser-validation harness file `.local/phase4-browser.json`. The application itself did not write that file.

That harness field and the stored emergency codes were removed. The application keeps issued recovery codes, authenticator secrets and emergency codes only in transient React state. Recovery services, actions and screens do not write them to `localStorage`, `sessionStorage`, files, logs, URLs or analytics. Database storage uses HMAC digests or ciphertext. The Phase 4A screenshot harness keeps synthetic secrets in process memory and masks them before capture.

## Password policy recommendation

The existing password requirement remains at least 6 characters and at most 256. It was not changed, so existing accounts stay compatible.

A later owner-approved change could require at least 10 characters for new passwords and password resets, while continuing to accept existing passwords at sign-in. Passphrases should be encouraged. Any such change should be announced and applied only to newly chosen passwords.

## Before and after UI

| Area | Phase 4 | Phase 4A |
| --- | --- | --- |
| Reset success | Reset instructions remained, with two Back to Sign In actions | Dedicated Password updated state with one Sign In action |
| Account Management | Mixed request list and raw event names | Separate pending, completed and activity sections |
| Activity | Dense technical log | Readable descriptions, icons, localized times, latest five and View all |
| Empty state | Minimal | Friendly empty states for each section |
| Authenticator | Enrollment only | Enrollment, same-device setup and replacement |
| Sign-in | Forgot password under Sign In | Same branding with tighter short-screen spacing |

Before: `docs/phase4-screenshots/phase4-reset-success-390.png` and `docs/phase4-screenshots/phase4-owner-dashboard-after-reset-390.png`.

After: `docs/phase4a-screenshots/reset-success-390.png` and `docs/phase4a-screenshots/owner-completed-390.png`.

## Screenshots

Production-build screenshots of synthetic accounts are in `docs/phase4a-screenshots/`. Widths covered are 320, 360, 390, 430 and tablet. Sensitive values were masked before capture.

| Screen | Files |
| --- | --- |
| Sign-in branding and Forgot password | `signin-brand-*.png`, `signin-forgot-*.png` |
| Forgot password | `forgot-password-*.png` |
| Request submitted | `request-submitted-*.png` |
| Pending owner request | `owner-pending-*.png` |
| Owner identity confirmation | `owner-identity-390.png` |
| Authenticator verification | `authenticator-setup-masked-390.png`, `owner-identity-390.png` |
| Recovery code issued, masked | `recovery-code-issued-masked-*.png` |
| Invalid and expired code errors | `invalid-code-*.png`, `expired-code-390.png` |
| Password reset success | `reset-success-*.png` |
| Account Management empty and populated | `owner-empty-390.png`, `owner-completed-390.png`, `owner-pending-*.png` |
| Emergency authenticator replacement | `emergency-replacement-390.png`, `emergency-replacement-setup-masked-390.png` |
| Dark mode | `recover-dark-390.png`, `owner-dashboard-dark-390.png` |

At 320×568 the sign-in branding stays at the top and Forgot password is reached with a short scroll. At 390×844 both are visible together. Primary actions use the existing 44–56 px touch targets. Success and confirmation states move focus to the status message. Errors use `role="alert"`, and pending actions show a loading state.

## Database and release safety

`0006_account_recovery.sql` is additive. It creates six recovery tables and does not rewrite users, sessions, trackers, entries or events.

`0007_owner_mfa_replacement.sql` adds two nullable columns to `owner_mfa` and extends the recovery event-type check. It is safe to re-apply.

The historical `0001_init.sql` change only adds `duplicate_table` handlers around three existing constraint blocks. The resulting schema is unchanged. Local migration application sends each file as a whole, so those handlers keep re-application safe. Production has already applied `0001` and does not re-run it. The change was retained and proven by applying the migrations twice on disposable databases.

Backup compatibility was verified on disposable local databases:

| Schema | Backup and isolated restore |
| --- | --- |
| Previous release, migrations 0001–0005 | Pass, 6 tables |
| Recovery release, migrations 0001–0007 | Pass, 12 tables |
| Current local dataset | Pass. Archive `1011-local-20261228-123521.dump.enc`. Restored users=5, trackers=39, entries=18356, events=290 |

A partial recovery schema is still refused.

## Disaster recovery invalidation

A restored archive can bring back sessions, recovery codes and emergency credentials that were valid when the backup was taken. After a real disaster recovery, and before reopening the application:

1. Delete all restored sessions.
2. Revoke every active recovery code and expire open recovery requests.
3. Rotate `TASBIHTRACK_RECOVERY_SECRET` so restored recovery and emergency-code digests no longer match.
4. Remove the restored `owner_mfa` and `owner_emergency_codes` rows and rotate `TASBIHTRACK_MFA_SECRET`.
5. Rotate `SESSION_SECRET` if session theft is suspected.
6. Re-enroll the owner authenticator and store the new emergency codes offline.
7. Confirm Account Management opens only for the configured owner UUID.

Do not restore into production or `tasbihtrack_dev` during drills.

## Zod advisory

`npm audit --omit=dev` still reports GHSA-mrhx-c7xc-m3w5 for Zod below 4.6.6: memory exhaustion while validating oversized constrained collections. The recovery schemas validate fixed objects with bounded strings and a UUID. They do not validate arrays, records, maps or sets. The recovery implementation is therefore not exposed through that collection path. No dependency upgrade was performed.

## Test results

| Gate | Result |
| --- | --- |
| `npm test` | 324 passed, 41 files. Recovery integration files now run serially because they share the local database |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. `/recover` 5.2 kB / 118 kB. `/recover/reset` 2.49 kB / 121 kB. Profile 14.1 kB / 189 kB |
| `db:verify` | Pass, including check 16 with replacement columns. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` | Checks 1–6, 8, 9, 11 and 12 PASS. Check 7 WARNING because API roles are absent. Check 10 UNKNOWN |
| Summary fixture tests | Pass |
| Synthetic backup and isolated restore | Pass for pre-0006 and post-0007 schemas |
| `npm audit --omit=dev` | 1 high Zod advisory, unchanged |
| `npm audit` | 17 findings: 9 moderate, 3 high, 5 critical. No unrelated upgrades |

## Performance comparison

Local production build, 3 samples, synthetic `bench_large`. These are not production numbers.

| Measure | Phase 4 local | Phase 4A local |
| --- | --- | --- |
| Large dashboard decoded response | 65,129 bytes | 65,116 bytes |
| Large warm startup, 390×844 | 143 ms | 146 ms |
| Large throttled warm startup | 736 ms | 693 ms |
| Large progress visual feedback | 56 ms | 55 ms |
| Large throttled visual feedback | 110 ms | 117 ms |

Dashboard startup did not fetch full history. Benchmark, payload breakdown, browser performance and offline PWA checks passed.

## Production setup sequence

Stop here until the owner authorizes the next steps.

1. Review this report and the synthetic screenshots.
2. Take and independently restore a production backup. The backup utility now accepts the pre-0006 schema.
3. Apply `0006_account_recovery.sql`, then `0007_owner_mfa_replacement.sql`.
4. Verify the schema summary shows six recovery tables and both replacement columns.
5. Generate two independent 32+ byte secrets for `TASBIHTRACK_RECOVERY_SECRET` and `TASBIHTRACK_MFA_SECRET`. Store them only in the server environment.
6. Set `TASBIHTRACK_APP_OWNER_USER_ID` to the existing owner account UUID.
7. Deploy, confirm `bom1`, and enroll the owner authenticator.
8. Store the emergency codes offline.
9. Verify a non-owner cannot open Account Management.
10. Keep the previous production deployment as the rollback target.

## Rollback procedure

1. Redeploy the previous production commit `abf9e4c6abc906b64a3c33ae216a6b3a6699005f`.
2. Leave the additive recovery tables and replacement columns in place. The previous application ignores them.
3. Revoke any issued recovery codes, or rotate `TASBIHTRACK_RECOVERY_SECRET`.
4. Remove the new environment variables only after the previous application is live.
5. Do not drop recovery tables during an emergency rollback.

## Remaining limitations

- All Phase 4A verification is local. Production has not been migrated, provisioned or deployed.
- Authenticator replacement requires at least one unused emergency code. Complete lockout is an operational procedure.
- Starting replacement consumes an emergency code even if replacement is later cancelled.
- Shared family networks share the IP rate-limit budget.
- Dismiss and revoke require the owner session but not a fresh authenticator code.
- The password minimum remains 6 characters.
- Large-account History still transfers the full account.
- The Zod advisory remains.
- `npm run db:test` still looks for `.env.local`.
- Installed-device certification remains outstanding.
- Group Tasbih is not started.

## Local commits

1. `5756932` Add owner authenticator replacement and recovery security coverage.
2. `8f0001a` Refine Account Management and public recovery screens.
3. `45b9664` Allow encrypted backups before and after the recovery schema.

This review and the Phase 4A screenshots follow in a documentation commit. Nothing is pushed.

## GO / NO-GO

**NO-GO for production.** The local implementation is ready for owner review. A production release still needs a new explicit authorization, a verified production backup, authorized migrations, owner provisioning and deployment verification.
