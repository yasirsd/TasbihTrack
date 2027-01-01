# 1011 Tracker engineering guide

1011 Tracker (TasbihTrack) is a mobile-first Islamic Dhikr, Tasbih and Durood PWA. Family members rely on real historical entries. Preserve user identity, privacy and every queued write.

## Recover before editing

1. Read this file, docs/PROJECT_STATUS.md, docs/ROADMAP.md, docs/DEVELOPMENT_HANDOFF.md, docs/NEW_COMPUTER_SETUP.md and the latest review. Check for nested guidance. Historical phase labels in source may predate this roadmap.
2. Confirm the root, current branch, upstream and yasirsd/TasbihTrack origin. Record git status -sb, git diff, git diff --cached, git show-ref, git log, git reflog (including origin/main), git stash list and git worktree list before remote refresh. Use git ls-remote for read-only comparison.
3. Inspect ignored .local evidence, open ports, embedded Postgres and project Node processes. Preserve previous work and evidence before rerunning tools. Resolve unexplained history changes before writing. Never reset, clean, stash, overwrite, rewrite history or kill unrelated processes.
4. Work on the existing local checkout. Do not create extra worktrees or pull requests. Make focused, tested local commits by explicit path. Leave unrelated files untouched. GitHub `main` is the production branch: pushing it deploys production. Development synchronization uses `development/phase5-sync`. Never push `main`, deploy, change dashboards, access production, run production SQL, purchase services or move infrastructure without new express authorization.

## Architecture and boundaries

- Next.js 15 App Router, React 19, TypeScript, Tailwind. See DESIGN_SYSTEM.md and RELEASE_CHECKLIST.md. Preserve Clay tokens, appearance precedence, accessible Arabic typography, avatar restrictions, focus, motion, keyboard and safe areas. Check narrow mobile screens.
- Server actions in lib/server/actions use pg with Supabase PostgreSQL, strict CA validation and session-derived ownership. Keep bcrypt cost 12, HttpOnly cookies, database expiry and revocation, transaction locks and UUID idempotency. No shared auth cache or provider migration. React cache applies within a request. Keep private fields out of client data and logs.
- Account recovery is owner-assisted. Authorize the application owner only by `TASBIHTRACK_APP_OWNER_USER_ID`. Fail closed when that UUID or the server-only `TASBIHTRACK_RECOVERY_SECRET` / `TASBIHTRACK_MFA_SECRET` values are missing. Never put recovery codes, MFA secrets or owner flags in `NEXT_PUBLIC_` variables, URLs, logs or the service-worker cache. Ordinary users do not enroll in MFA. The public recovery path cannot reset the owner account.
- DataProvider consumes packed daily rows and recent amounts. History and tracker detail load bounded cursor pages. Totals come from packed daily rows or History aggregates, not from loaded pages. Preserve date keys, exact totals, user filters and offline replay. Use lib/cache/local-cache.ts by_user indexing. Retain failed writes and original UUIDs across logout and SW upgrades. Never clear IndexedDB to fix sync. Cache only credential-free generic HTML. Bump public/sw.js version with shell changes.
- Keep vercel.json pinned to bom1. Owner-confirmed project settings and live deployment are separate facts. Stay within free infrastructure.

## Local work and gates

Use Node 22 and npm with package-lock.json. Check environment names without printing values. No remote connection string, token, private records, dump or .env in output or commits.

- Use the existing embedded PostgreSQL 17 cluster at 127.0.0.1 port 55432, database tasbihtrack_dev, TASBIHTRACK_LOCAL_DB=1. Reject overrides, remote fallbacks and unexpected users. Bench users bench_small, bench_medium and bench_large remain the performance fixtures. Local recovery validation may also use synthetic recowner and recuser. Start with npm run db:dev only when needed (it applies local migrations 0001–0008). npm run db:seed replaces fixtures, so reserve it for a new isolated dataset. Stop only your own cluster via npm run db:dev:stop.
- Run npm run dev locally. Check npm run db:verify, npm run db:verify:summary and npm run db:verify:summary:test (disposable databases and roles on the dedicated cluster). For encrypted synthetic drills use npm run db:backup -- --test and npm run db:backup:verify -- --test --restore-local with a fresh process-only random TASBIHTRACK_BACKUP_PASSPHRASE. Keep archives private.
- Run npm test, npm run typecheck -- --incremental false, npm run lint, npm run lint:sql, npm run avatars:verify, npm run build, npm audit --omit=dev and npm audit. Record findings separately. Keep tests intact. Avoid unrelated dependency changes.
- After a local production build run npm run benchmark, node scripts/phase3-payload-breakdown.mjs, node scripts/phase3-browser-perf.mjs and node scripts/phase3-offline-pwa.mjs sequentially. Requires Chrome, ports 3011–3013 and 9223–9225. Browser tests append synthetic entries. Preserve .local/cert-* before repeating. Never run debug scratch scripts blindly.
- Record method, sample counts, environment, failures, limitations and decision in docs. Keep the Markdown review and standalone HTML aligned. Include only synthetic screenshots and sanitized metrics. Update status and roadmap at handoff.
