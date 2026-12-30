# 1011 Tracker · Phase 5A security and dependency review

30 December 2026 · Local development only · Synthetic accounts only

## Decision

**Phase 5A is complete locally. Production remains unchanged.** Safely remediable dependency findings were patched, confirmed defensive gaps were closed, and the stronger password policy is proposed for owner approval. The application is not completely secure merely because these checks passed. No production database access, production backup, migration, owner provisioning, Vercel change, push or deployment was performed.

Start with this review, the [standalone HTML](PHASE5A_SECURITY_REVIEW.html), [roadmap](ROADMAP.md) and [engineering guide](../AGENTS.md).

## Executive summary

Fresh audits were run before any change. Production dependencies reported 1 high finding: Zod below 4.6.6, GHSA-mrhx-c7xc-m3w5. The full audit reported 17 findings: 9 moderate, 3 high and 5 critical. `npm audit fix --force` was not used.

Non-breaking overrides cleared the lint-tooling findings for brace-expansion, cross-spawn, js-yaml, minimatch and the `@typescript-eslint` packages that depended on them. Happy DOM was upgraded from 15.11.7 to 21.0.4 after the component tests passed. Zod stays on 3.25.76 because 3.x has no patch and 4.6.7 is a breaking production upgrade. Vitest stays on 2.1.9 because 4.x removes `environmentMatchGlobs`, requires Vite 6, and a trial install failed in npm.

After the changes, `npm audit --omit=dev` still reports the Zod advisory. The full audit reports 7 findings, all remaining in the Vitest/Vite test stack plus Zod.

Confirmed defensive work: session cookies are now cleared with the same path and flags used at sign-in; server action logs no longer dump raw errors or import payloads; production responses send HSTS without preload. Password rules were reviewed and left unchanged pending owner approval.

Performance was measured before and after on the same local production-build method. Dashboard decoded payload stayed 65,139 bytes. Warm startup and progress feedback stayed in the same range. No recovery or owner-only library was added to dashboard startup.

## Baseline

| Item | Value |
| --- | --- |
| Local HEAD at start | `f925268` on `main` |
| `origin/main` | `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` |
| Tests at start | 338 passing |
| Production | Unchanged at `abf9e4c` |
| Working tree leftovers preserved | `tsconfig.tsbuildinfo` and inherited scratch scripts |

## Dependency investigation

Installed versions at the start of Phase 5A: `zod@3.25.76`, `vitest@2.1.9`, `happy-dom@15.11.7`, `next@15.5.31`.

### Before

| Audit | Result |
| --- | --- |
| `npm audit --omit=dev` | 1 high |
| `npm audit` | 17 findings: 9 moderate, 3 high, 5 critical |

### After

| Audit | Result |
| --- | --- |
| `npm audit --omit=dev` | 1 high, Zod only |
| `npm audit` | 7 findings: 3 moderate, 1 high, 3 critical |

### Every advisory and its disposition

| Package | Severity | Prod or dev | Direct or transitive | Exposure | Remediation | Breaking risk | Disposition |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `zod` GHSA-mrhx-c7xc-m3w5 | High | Production | Direct | Memory exhaustion if an unbounded or late-bounded array/set/map is parsed. Recovery schemas use bounded strings and UUIDs, not collections. Backup and local import already reject oversized arrays in `boundedArray` before Zod walks items. | No 3.x patch. Fix is Zod `>=4.6.6`. Latest 3.x is 3.25.76. | High. Zod 4 changes APIs such as `invalid_type_error`. | Mitigated in application code. Major upgrade deferred. |
| `brace-expansion` GHSA-q2hr-2g5m-vwhr, GHSA-qhr7-859c-m2p7, GHSA-6j4f-fj2g-mc7p | High | Development | Transitive | Local lint only. Not shipped to browsers. | 1.1.22 and 5.1.6 | Low | Patched by override. |
| `cross-spawn` GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f | Critical | Development | Transitive | Windows command injection in local ESLint process spawning. | 7.1.2 | Low | Patched by override. |
| `js-yaml` GHSA-2883-xcg3-v3hh | High | Development | Transitive | Local ESLint config parsing. | 4.3.3 | Low | Patched by override. |
| `minimatch` GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 | Moderate | Development | Transitive | Local `@typescript-eslint` globbing. | 11.0.31 via `@typescript-eslint` 8.79.0 | Low for lint | Patched by override. Lint passed. |
| `@typescript-eslint/*` 8.67.0 | Moderate | Development | Transitive through `eslint-config-next` | Local lint only. Flagged because they depended on vulnerable minimatch. | 8.79.0 | Low | Overridden. Next itself was not upgraded. |
| `happy-dom` GHSA-37j7-fg3j-429f, GHSA-w4gp-fjgq-3q4g, GHSA-6q6h-j7hj-3r64, GHSA-c8p4-j97h-3vg8, GHSA-5fpq-26gf-qwcr | Critical | Development | Direct | Local component tests only. Tests do not load untrusted remote HTML. | 21.0.4. 20.14.6 is still flagged. | Major. v20 disables JS evaluation by default. v21 disables CSS and iframe loading by default. | Upgraded. 339 tests passed. |
| `vitest` and `@vitest/mocker` GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8, GHSA-5xrq-8626-4rwp | Moderate to critical | Development | Direct / transitive | Local test runner and optional UI/dev server. Not used in production. | 4.1.12 or 5.1.2 | High. Vitest 4 removes `environmentMatchGlobs` and needs Vite 6. | Deferred. Trial `npm install -D vitest@4.1.12` failed with an npm arborist error. |
| `vite` and `vite-node` including GHSA-67mh-4wv8-2f99 via esbuild | Moderate to critical | Development | Transitive | Local Vitest toolchain. | Comes with a Vitest major upgrade. | High | Deferred with Vitest. |
| `esbuild` GHSA-67mh-4wv8-2f99 | Moderate | Development | Transitive | esbuild development server CORS. This app uses Next, not esbuild serve, in normal work. | `>=0.25.0`, pulled by newer Vite/Vitest | Medium | Deferred with Vitest. |
| `tinypool` GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr | Critical | Development | Transitive | Local Vitest worker pool. Needs prototype pollution first. | 2.1.2, pulled by newer Vitest | High if forced through Vitest 5 | Deferred with Vitest. |

`npm audit fix` without `--force` was previewed. It would have patched some lint packages and also added a large set of optional platform packages. Targeted overrides were used instead.

## Zod compatibility

The advisory affects Zod through 4.6.5, including every 3.x release. The 4.6.6 fix checks array, set and map size before walking elements. Unbounded collections can still accumulate one issue per failing element.

This application already treats that as a real import risk. `boundedArray` rejects oversized backup and local-migration arrays before item parsing. A unit test proves oversized input never visits an item. Remaining Zod use is objects, bounded strings, UUIDs, dates and numbers.

A Zod 4 migration would need a dedicated compatibility pass for schema helpers, error maps and inferred types. That work was not started in Phase 5A.

## Password policy review

Current rule for registration, password change, recovery reset and owner reauthentication: 6 to 256 characters. Sign-in uses the same schema. Password fields allow paste and password managers. Reset copy already says password managers are supported. No field blocks paste.

bcrypt only uses the first 72 bytes. A local check hashed a 72-character value and then accepted a longer value with the same first 72 bytes. Unicode passwords can exceed 72 bytes before they reach 72 characters. The current 256-character maximum therefore allows silent truncation for newly chosen passwords.

Existing accounts keep working. No user was forced to reset a password. The live policy was not changed.

### Recommendation for owner approval

Apply only to newly chosen passwords: registration, password change, recovery reset, and any future owner password set.

- Minimum 10 characters.
- Maximum 72 UTF-8 bytes. Reject a longer value. Do not truncate.
- Normalize Unicode to NFC before measuring and hashing a newly chosen password.
- Allow spaces, paste, passphrases and password managers.
- Do not require mixed case, digits or symbols.
- Keep sign-in and current-password checks compatible with existing hashes, including passwords shorter than 10 characters or longer than 72 bytes.
- Do not expire or force-reset existing passwords.
- Announce the change before enabling it.

Until that approval, the 6-character minimum and 256-character maximum remain.

## Defensive review

Local source and synthetic accounts only.

| Area | Finding | Change |
| --- | --- | --- |
| Server authentication and authorization | Session-derived ownership, `requireUser`, and owner UUID checks fail closed. Tracker, entry, backup and recovery queries scope by user id. | None |
| Session lifecycle | Tokens are random, stored as HMAC-SHA256 hashes, expire in the database, and are revoked on logout, password change and recovery reset. Other sessions are cleared on password change. | Cookie clearing now repeats `path=/`, `HttpOnly`, `SameSite=Lax` and the production `Secure` flag. |
| Cookies | `tt_sid` is HttpOnly, SameSite=Lax, and Secure in production. | Logout clearing aligned with those attributes. |
| Request validation and size | Auth, recovery, tracker and import payloads use Zod. Oversized import arrays are rejected before item parsing. Next.js still applies its default action body limit. | None beyond existing bounds. |
| Sensitive information | Recovery codes, MFA secrets and owner flags stay server-side. No `NEXT_PUBLIC_` secrets. Client session cache stores the public user profile, not the password or session token. | Import validation logs now record issue counts and codes, not payload values. Auth action failures log a name and optional code, not the raw error. |
| Recovery and MFA | Owner UUID, recovery secret and MFA secret fail closed. Public recovery cannot reset the owner. Rate limits persist in `recovery_rate_events`. Replacement is session-bound and expires. | None |
| Login rate limit | Failed sign-ins persist in `login_attempts` for 15 minutes. | None |
| Account deletion | Requires the current password, then deletes the user row. Child rows cascade. | None |
| Import and export | Export and import require a session and operate on that user's rows. Import replaces only that user's trackers. | Logging sanitized. |
| Offline cache privacy | Service worker caches generic HTML and static assets. Personalized `/app` navigations are network-only. Inactive snapshots are dropped; queued writes stay. | None |
| Environment separation | Local commands require `TASBIHTRACK_LOCAL_DB=1` and the isolated URL. Recovery secrets are server-only. | None |
| Security headers | Frame denial, nosniff, referrer policy and permissions policy were already set. Production HSTS was previously observed from the platform. CSP remains deferred because of the inline appearance script. | App now also sends `Strict-Transport-Security: max-age=31536000; includeSubDomains` in production. No preload. |
| Logging | Recovery actions already avoided raw error dumps. Auth and import paths logged raw errors or Zod issues. | Sanitized. |

`ownerStatusAction` still returns `mfaEnrolled: false`. The profile gate uses only `isOwner` and `pendingCount`. The owner dashboard loads enrollment state separately. This is leftover status data, not an authorization bypass.

## Performance

Local production build, synthetic `bench_large`, median of 3 samples. p95 is the highest of the 3 samples.

| Measure | Phase 4B report | Phase 5A before | Phase 5A after |
| --- | --- | --- | --- |
| Dashboard decoded response | 65,104 bytes | 65,139 bytes | 65,139 bytes |
| Warm startup, 390×844 | 146 ms | 140.2 ms, p95 153.6 | 141.6 ms, p95 162.6 |
| Throttled warm startup | 658 ms | 701.1 ms, p95 729.5 | 724.7 ms, p95 734.3 |
| Progress visual feedback | 56 ms | 31.8 ms, p95 55.8 | 31.4 ms, p95 57.0 |
| Throttled visual feedback | 116 ms | 124.0 ms, p95 177.2 | 129.3 ms, p95 132.2 |

The 35-byte payload difference from the Phase 4B report matches later synthetic history growth, not a client change. Dashboard First Load JS stayed 228 kB. Profile stayed 14.1 kB / 189 kB. Warm startup and unthrottled feedback stayed close to the Phase 5A before run and the Phase 4B report. Throttled timings moved by tens of milliseconds with only 3 samples and no added client JavaScript, network call or authentication request. That variance is recorded; it is not treated as a product regression from these server-side changes.

Packed dashboard payload for `bench_large` was 63,587 bytes before and 63,588 bytes after. Full history remained about 4.73 MB.

## Verification

| Gate | Result |
| --- | --- |
| `npm test` | 339 passed, 42 files |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. Profile 14.1 kB / 189 kB. Dashboard 197 B / 228 kB |
| `db:verify` | Pass. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` and fixture tests | Pass. Check 7 WARNING and check 10 UNKNOWN, expected locally |
| Synthetic backup and isolated restore | Pass. `1011-local-20261230-115048.dump.enc`, users=5, trackers=39, entries=18548, events=290 |
| Browser performance, payload, offline PWA | Pass |
| Account recovery integration and Phase 4B browser checks | Pass. 33 browser checks |
| `npm audit --omit=dev` | 1 high Zod advisory remains |
| `npm audit` | 7 findings remain in Zod and the Vitest stack |

Entries rose from the Phase 4B restore count because later browser checks append synthetic progress. The restore used a disposable database. `tasbihtrack_dev` was not reset.

## Remaining risks

- Passing tests and audits do not prove the application is completely secure.
- Zod 3.x remains unpatched. Import bounds reduce the known collection path; they do not upgrade the library.
- Vitest 2, Vite 5, esbuild 0.21 and tinypool 1.x remain on the local test stack.
- The password minimum is still 6 characters, and bcrypt can still truncate a newly chosen password longer than 72 bytes, until the owner approves a new policy.
- There is still no Content-Security-Policy.
- Login throttling is stored by username, not by a global IP budget.
- Shared family networks share the recovery IP rate-limit budget.
- Large-account History still transfers the full account.
- Production remains on `abf9e4c`. Recovery migrations are still unapplied there.
- Installed-device certification remains outstanding.

## Files changed

- `package.json`, `package-lock.json`
- `lib/server/session.ts`, `lib/server/session-invariants.test.ts`, `lib/server/safe-log.ts`
- `lib/server/actions/auth-actions.ts`, `lib/server/actions/migration-actions.ts`
- `next.config.mjs`
- `docs/PHASE5A_SECURITY_REVIEW.md`, `docs/PHASE5A_SECURITY_REVIEW.html`
- `docs/PROJECT_STATUS.md`, `docs/ROADMAP.md`

## Local commits

1. `d3072f3` Patch safely remediable development dependency advisories.
2. `c8a93fe` Harden session cookie clearing, server logs, and production HSTS.
3. The review commit that records this document, the HTML copy, status and roadmap.

Production was not pushed.

## Updated roadmap

Phase 5A closes the safely remediable dependency findings and the confirmed logging, cookie-clearing and HSTS gaps. Phase 5 remains open for the deferred Zod and Vitest upgrades, the owner password-policy decision, CSP, and the remaining integrity work.

## Recommended Phase 5B

1. Owner decision on the newly-chosen password policy above.
2. A planned Zod 4 compatibility branch of work on `main`, with schema, type and import tests, only after that investigation is accepted.
3. A planned Vitest 4 upgrade: replace `environmentMatchGlobs`, confirm Vite 6, and re-run the full test suite.
4. CSP design that accounts for the inline appearance script.
5. Concurrent and multi-tab offline write checks, if still outstanding.
6. No Group Tasbih work, production migration, push or deployment without new authorization.
