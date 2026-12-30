# 1011 Tracker · Phase 5B security review

30 December 2026 · Local development only · Synthetic accounts only

## Decision

**Phase 5B is complete locally. Production remains unchanged.** The owner password decision is applied, Zod and the test stack are on patched compatible versions, and an application Content-Security-Policy is enforced after local Report-Only validation. The application is not completely secure merely because these checks passed. No production database access, production backup, migration, owner provisioning, Vercel change, push or deployment was performed.

Start with this review, the [standalone HTML](PHASE5B_SECURITY_REVIEW.html), [Phase 5A review](PHASE5A_SECURITY_REVIEW.md), [roadmap](ROADMAP.md) and [engineering guide](../AGENTS.md).

## Executive summary

The owner kept the 6-character minimum and rejected composition rules, forced resets and expiration. Newly chosen passwords are now rejected when they exceed 72 UTF-8 bytes, so bcrypt cannot silently truncate a new password. Sign-in, current-password checks and owner reauthentication still accept existing hashes, including passwords longer than 72 bytes.

Zod moved from 3.25.76 to 4.6.7. Validation messages, import bounds and inferred types were preserved. `z.guid()` keeps the Zod 3 UUID acceptance of any 8-4-4-4-12 hex value.

The previous Vitest 4 install failed in npm 10.9.9 with `Cannot read properties of null (reading 'edgesOut')`. The same arborist crash reproduced. A one-off npm 11.7.0 install of `vitest@4.1.12` and `vite@6.4.6` succeeded. `environmentMatchGlobs` was replaced with Vitest projects. All 348 tests passed. `npm audit fix --force` was not used.

CSP was designed for Next.js inline bootstrap scripts, the appearance prepaint script, the service worker, blob confetti workers and same-origin avatars. It was checked locally as Report-Only, then enforced. No nonce middleware was added.

Login throttling remains 8 failures per username in 15 minutes. Family members sharing Wi-Fi are not locked out by another person's failures. Ordinary users gained no extra authentication step.

Dashboard decoded payload for `bench_large` stayed 65,140 bytes. Warm startup and progress feedback stayed in the same range across 7 samples.

## Baseline

| Item | Value |
| --- | --- |
| Local HEAD at start | `61ba802` on `main` |
| `origin/main` | `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` |
| Tests at start | 339 passing |
| Production | Unchanged at `abf9e4c` |
| Working tree leftovers preserved | `tsconfig.tsbuildinfo` and inherited scratch scripts |

## Owner password decision

Applied only to newly chosen passwords: registration, password change and recovery reset.

| Rule | Decision |
| --- | --- |
| Minimum length | 6 characters, unchanged |
| Numeric-only or alphabetic-only | Allowed |
| Uppercase, symbols, composition | Not required |
| Spaces, paste, password managers | Retained |
| Forced reset or expiration | None |
| Existing accounts | Compatible |
| Newly chosen maximum | 72 UTF-8 bytes. Longer values are rejected with `Password is too long.` |
| Sign-in and current-password checks | Still 6 to 256 characters, including existing passwords longer than 72 bytes |
| Owner MFA, session protection, rate limiting | Retained |

`passwordSchema` remains the sign-in and current-password schema. `newPasswordSchema` is used by registration, `changePasswordAction` and recovery reset. Hints still say “At least 6 characters.”

## Zod 4 compatibility

Installed `zod@4.6.7`, which includes the 4.6.6 collection-size fix for GHSA-mrhx-c7xc-m3w5.

| Area | Change |
| --- | --- |
| `invalid_type_error` | Replaced with Zod 4 `error`. The message remains `Must be a number.` |
| UUID checks | `z.string().uuid()` in Zod 4 is RFC-strict and rejected fixture IDs such as `11111111-1111-1111-1111-111111111111`. `z.guid({ error: "Invalid uuid" })` preserves the previous 8-4-4-4-12 acceptance. |
| `z.infer` | Unchanged |
| `z.ZodTypeAny` | Replaced with `z.ZodType` in `boundedArray` |
| Object parsing | Unknown keys are still stripped |
| Import bounds | `boundedArray` still rejects oversized tracker and entry arrays before item parsing. The existing visit test still proves an oversized import never walks an item. |
| Malformed input | Backup schema tests still reject null, primitives, arrays, unknown versions and invalid amounts |

Server actions continue to `safeParse` at the same boundaries.

## Vitest and Vite

Installed at the start: `vitest@2.1.9`, Vite 5.4.21 as a Vitest transitive dependency, `happy-dom@21.0.4`.

`npm install -D vitest@4.1.12 vite@6.4.6` failed under the project's npm 10.9.9 with the same arborist `edgesOut` crash seen in Phase 5A. The tree stayed on Vitest 2. A one-off `npx npm@11.7.0 install -D vitest@4.1.12 vite@6.4.6` succeeded. After that, the project's npm 10.9.9 could read the lockfile (`npm install --package-lock-only`). Global npm was not changed.

Vitest 4 requires Vite 6. `vite@6.4.6` is now a direct devDependency. `environmentMatchGlobs` was replaced with two projects: `happy-dom` for `components/**/*.test.tsx`, and `node` for the remaining suite. File parallelism stays off. Coverage was not reduced and no test was disabled.

Vitest 4.1.12 no longer depends on tinypool. esbuild moved to 0.25.12.

## Content Security Policy

The policy is sent from `next.config.mjs` on every response:

```
default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; media-src 'self'
```

| Decision | Reason |
| --- | --- |
| No nonce middleware | A nonce would force dynamic rendering on every request and would not match HTML cached by the service worker. |
| `script-src 'unsafe-inline'` | Next.js injects inline bootstrap scripts. The appearance prepaint script is inline by design and changes with the appearance cookie, so a stable hash is awkward. |
| `style-src 'unsafe-inline'` | Existing React inline styles. |
| `img-src 'self' data: blob:` | Same-origin avatar PNGs. |
| `worker-src 'self' blob:` | Service worker plus canvas-confetti blob workers. |
| `connect-src 'self'` | App requests stay on this origin. |
| No `upgrade-insecure-requests` | Local production verification uses HTTP. |
| Header, not per-request work | Avoids extra runtime cost. |

Local validation used the production build on `127.0.0.1:3014`. Report-Only produced no `securitypolicyviolation` events on sign-in, dashboard, history, insights, profile, recovery or the signed-in offline shell. Appearance prepaint ran, the service worker controlled the page, an avatar PNG loaded, and a blob worker started. The same pages then ran under the enforcing header with no violations. Add Progress still opened.

## Authentication protections

Login throttling is still stored in `login_attempts` by username: 8 failures in 15 minutes. It is not an IP lock, so one family member's failures do not block others on the same Wi-Fi.

Session cookies remain HttpOnly, SameSite=Lax, and Secure in production. Remembered sessions last 60 days; otherwise the server TTL is 1 day. Logout still clears the cookie with the sign-in path and flags.

Owner MFA, recovery secrets and owner UUID checks are unchanged. Ordinary users still do not enroll in MFA.

Recovery request and redeem limits remain partly IP-scoped: 15 requests per IP per hour and 10 redeems per IP per hour. That budget can be shared on family Wi-Fi. It was left unchanged so recovery abuse protection stays in place. Username recovery requests remain limited to 3 per hour.

## Performance

Local production build, synthetic accounts, median of 7 samples. p95 is the nearest-rank value of those 7 samples. The limited profile uses 4× CPU throttling and a constrained network. The first before-change browser run timed out once on a dashboard prime wait; a retry completed. The first after-change browser run timed out the same way; a retry completed. Reported numbers are from the successful 7-sample runs.

| Measure, `bench_large` | Phase 5B before | Phase 5B after |
| --- | --- | --- |
| Dashboard decoded response | 65,140 bytes | 65,140 bytes |
| Warm startup, 390×844 | 138.5 ms, p95 150.5 | 144.5 ms, p95 203.2 |
| Throttled warm startup | 698.5 ms, p95 756.4 | 713.8 ms, p95 805.3 |
| Progress visual feedback | 54.3 ms, p95 57.8 | 55.7 ms, p95 60.9 |
| Throttled visual feedback | 123.3 ms, p95 127.5 | 121.2 ms, p95 131.2 |

Dashboard First Load JS stayed 228 kB. Profile stayed 14.1 kB / 189 kB. Packed dashboard payload for `bench_large` was 63,588 bytes before and 63,589 bytes after, matching later synthetic history growth. Full history remained about 4.74 MB. No dedicated History optimization was started. CSP is a response header and did not add client JavaScript or an authentication request.

Warm and throttled medians moved by a few to fifteen milliseconds. One after-change warm sample reached 203 ms. That variance is recorded. It is not treated as a payload or interaction regression.

## Verification

| Gate | Result |
| --- | --- |
| `npm test` | 348 passed, 44 files. The previous 339 tests remain, plus password, Zod, CSP and login-throttle coverage. |
| Typecheck, lint, SQL lint, avatars | Pass |
| Production build | Pass. Profile 14.1 kB / 189 kB. Dashboard 197 B / 228 kB |
| `db:verify` | Pass. Check 13 UNKNOWN, expected locally |
| `db:verify:summary` and fixture tests | Pass. Check 7 WARNING and check 10 UNKNOWN, expected locally |
| Synthetic backup and isolated restore | Pass. `1011-local-20261230-122646.dump.enc`, users=5, trackers=39, entries=18744, events=290 |
| Browser performance, payload, offline PWA | Pass after the recorded prime-wait retries |
| Account recovery integration and Phase 4B browser checks | Pass. 33 browser checks |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` | 0 vulnerabilities |

Entries rose because later browser checks append synthetic progress. The restore used a disposable database. `tasbihtrack_dev` was not reset.

## Remaining risks

- Passing tests and audits do not prove the application is completely secure.
- CSP still allows `'unsafe-inline'` scripts and styles because of Next.js bootstrap code and the appearance prepaint script.
- The password minimum remains 6 characters, by owner decision.
- Existing passwords longer than 72 bytes can still sign in; bcrypt still uses only the first 72 bytes of those older values.
- Recovery request and redeem limits still share an IP budget on family Wi-Fi.
- Large-account History still transfers the full account.
- Production remains on `abf9e4c`. Recovery migrations are still unapplied there.
- Installed-device certification remains outstanding.
- Installing Vitest 4 on this machine needed a one-off npm 11 CLI because npm 10.9.9 crashed in arborist.

## Files changed

- `package.json`, `package-lock.json`, `vitest.config.ts`
- `lib/validation.ts`, `lib/validation.test.ts`
- `lib/server/actions/auth-schemas.ts`, `lib/server/actions/auth-actions.ts`, `lib/server/actions/recovery-schemas.ts`, `lib/server/actions/bounded-array.ts`
- `next.config.mjs`, `lib/server/security-invariants.test.ts`
- `docs/PHASE5B_SECURITY_REVIEW.md`, `docs/PHASE5B_SECURITY_REVIEW.html`
- `docs/PROJECT_STATUS.md`, `docs/ROADMAP.md`

## Local commits

1. `a6b284c` Apply the owner password decision and upgrade Zod and Vitest.
2. `7ffde02` Enforce a Content-Security-Policy compatible with the local app shell.
3. `83e6735` Record the Phase 5B security and dependency review.

Production was not pushed.

## Updated roadmap

Phase 5B closes the deferred Zod and Vitest upgrades, applies the owner password decision, and adds a locally validated CSP. Dedicated History optimization, Group Tasbih, production migration, push and deployment remain unauthorized.
