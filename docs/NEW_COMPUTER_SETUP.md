# 1011 Tracker · new computer setup

1 January 2027 · Local development only

This guide recreates a local 1011 Tracker checkout on another computer. It does not deploy production, apply production migrations, or copy family records.

Read [DEVELOPMENT_HANDOFF.md](DEVELOPMENT_HANDOFF.md), [PROJECT_STATUS.md](PROJECT_STATUS.md), [ROADMAP.md](ROADMAP.md) and [AGENTS.md](../AGENTS.md) after the app starts.

## Supported toolchain

| Tool | Version used for certification |
| --- | --- |
| Node.js | 22.23.4 |
| npm | 10.9.9 |
| PostgreSQL | Embedded 17.12 on `127.0.0.1:55432` |
| OS for `npm run db:dev` | Windows. The start script currently imports `@embedded-postgres/windows-x64` and refuses other platforms |

Use Node 22. Do not use a remote connection string for local work.

## Clone and branch

GitHub `main` is the production branch. Pushing `main` creates a Vercel Production deployment. Continue development from the synchronized development branch:

```powershell
git clone https://github.com/yasirsd/TasbihTrack.git
cd TasbihTrack
git checkout development/phase5-sync
```

macOS or Linux:

```bash
git clone https://github.com/yasirsd/TasbihTrack.git
cd TasbihTrack
git checkout development/phase5-sync
```

Stay off `main` unless the owner later authorizes a production release.

## Install dependencies

Windows PowerShell:

```powershell
npm ci
```

macOS or Linux:

```bash
npm ci
```

Use the committed `package-lock.json`. Do not run `npm ci --ignore-scripts` if you need the embedded PostgreSQL, esbuild and resolver install scripts.

## Local environment

The repository contains only `.env.example` with empty placeholders. Git does not carry:

- `.env.development.local`
- `.env.local`
- `.local/dev-db.json`
- `.local/pgdata`
- backup archives
- recovery codes, MFA secrets or the owner UUID

On Windows, `npm run db:dev` creates `.local/dev-db.json` and `.env.development.local` with local-only values. Required names:

| Name | Purpose |
| --- | --- |
| `TASBIHTRACK_LOCAL_DB=1` | Forces the isolated local database path |
| `POSTGRES_URL` | Local URL for `127.0.0.1:55432` / `tasbihtrack_dev` |
| `SESSION_SECRET` | Local session HMAC secret |
| `TASBIHTRACK_RECOVERY_SECRET` | Local recovery HMAC secret |
| `TASBIHTRACK_MFA_SECRET` | Local MFA encryption secret |
| `TASBIHTRACK_APP_OWNER_USER_ID` | Local synthetic owner UUID after recovery accounts exist |

Never put those values in `NEXT_PUBLIC_` variables, Git, screenshots or chat. Never copy production Vercel values onto a development computer unless the owner separately authorizes a production task.

A fresh computer must default to local development. Local scripts refuse non-local database URLs. Do not point `POSTGRES_URL` at Supabase for ordinary development.

## Local PostgreSQL

Windows:

```powershell
npm run db:dev
```

That command initializes `.local/pgdata` if needed, listens only on `127.0.0.1:55432`, creates database `tasbihtrack_dev`, and applies migrations `0001` through `0008` in filename order:

1. `0001_init.sql`
2. `0002_user_profile.sql`
3. `0003_dapvatar_only.sql`
4. `0004_two_character_avatar.sql`
5. `0005_remove_bad_word_expression.sql`
6. `0006_account_recovery.sql`
7. `0007_owner_mfa_replacement.sql`
8. `0008_progress_lifecycle.sql`

There is no `0009` migration. Do not edit released migration files.

Stop only this project's cluster:

```powershell
npm run db:dev:stop
```

macOS: `npm run db:dev` is not supported yet. Do not substitute a production database. A later change can add the matching `@embedded-postgres` platform package and remove the Windows-only guard. Until then, use a Windows machine for the isolated cluster, or add that platform support as a reviewed local change.

## Synthetic accounts

After the cluster is up:

```powershell
npm run db:seed
```

`db:seed` replaces fixtures. Use it for a new isolated dataset, not to repair an existing one. Performance fixtures are `bench_small`, `bench_medium` and `bench_large`. The local fixture password is the synthetic value in `scripts/lib/synthetic-data.mjs`. It is not a family password.

Recovery browser checks can create `recowner` and `recuser`:

```powershell
node scripts/setup-phase4-browser-accounts.mjs
```

That script writes credentials only to gitignored `.local` storage.

## Start the app

```powershell
npm run dev
```

Open the local Next.js URL printed by the command. Port 3000 may already belong to another project; do not kill unrelated processes.

For a production-mode local check:

```powershell
npm run build
npx next start -H 127.0.0.1 -p 3011
```

## Tests and gates

```powershell
npm test
npm run typecheck -- --incremental false
npm run lint
npm run lint:sql
npm run avatars:verify
npm run build
npm run db:verify
npm run db:verify:summary
npm audit --omit=dev
npm audit
```

Account recovery:

```powershell
node scripts/phase4b-offline-reset.mjs
```

Offline and performance, after a local production build, sequentially:

```powershell
npm run benchmark
node scripts/phase3-payload-breakdown.mjs
node scripts/phase3-browser-perf.mjs
node scripts/phase3-offline-pwa.mjs
```

Those browser scripts need Chrome and ports 3011–3013 and 9223–9225. They append synthetic entries. Preserve `.local/cert-*` before repeating them.

Encrypted synthetic backup:

```powershell
npm run db:backup -- --test
npm run db:backup:verify -- --test --restore-local
```

Use a fresh process-only `TASBIHTRACK_BACKUP_PASSPHRASE`. Keep archives private.

## Windows PowerShell notes

- Do not use bash `&&` in Windows PowerShell 5. Run commands separately or use `;`.
- `git rev-parse @{u}` is parsed as a hash literal. Use `git branch -vv`.
- PowerShell `>` can write UTF-16. Prefer Node scripts when writing JSON evidence.
- `npm.cmd` is the safe executable name if script execution policy blocks `npm.ps1`.

## Private transfer checklist

Transfer these privately if the new computer must resume the same local cluster. Do not put them in GitHub:

- [ ] Local database password and `.local/dev-db.json`
- [ ] `.env.development.local`
- [ ] `.local/pgdata` only if the existing synthetic dataset must be preserved
- [ ] Local `SESSION_SECRET`, `TASBIHTRACK_RECOVERY_SECRET` and `TASBIHTRACK_MFA_SECRET`
- [ ] Local synthetic owner UUID for `TASBIHTRACK_APP_OWNER_USER_ID`
- [ ] Any local encrypted backup archives and their passphrases
- [ ] Confirmation that production Vercel and Supabase secrets stay off the development computer

A new computer can also start empty: clone, `npm ci`, `npm run db:dev`, `npm run db:seed`. That creates a fresh synthetic dataset and does not need the old cluster files.

## Continue safely

- Work on the checked-out development branch. Do not push `main`.
- Do not deploy, change Vercel, access production SQL, or apply production migrations without new owner authorization.
- Do not clear IndexedDB to repair sync.
- Do not start Group Tasbih implementation without owner approval.
- Read [DEVELOPMENT_HANDOFF.md](DEVELOPMENT_HANDOFF.md) for the next milestone.
