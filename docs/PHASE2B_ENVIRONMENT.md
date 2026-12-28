# 1011 Tracker — Phase 2B Environment Confirmation

**Project:** 1011 Tracker (formerly TasbihTrack)  
**Phase:** 2B — Owner environment confirmation, region pin preparation, free-plan backup design, read-only schema checks  
**Date:** 27 December 2026  
**Branch:** `main`  
**Production URL:** https://tasbih-track.vercel.app  

This phase preserves all accounts, trackers, and Dhikr history. No production database was queried by the agent. No dump was taken. No push or deploy was performed.

---

## A. Owner-confirmed Supabase environment

The owner verified these values directly from the Supabase dashboard:

| Item | Confirmed value |
| --- | --- |
| Project | `tasbihtrack-db` |
| Plan | Free |
| Database status | Healthy |
| Database region | South Asia (Mumbai) |
| AWS region | `ap-south-1` |
| Compute | Nano |
| CPU | 3% |
| RAM | 52% |
| Disk | 15% |
| Connections | 6/60 |
| Last backup | No backups |
| Last migration | No migrations recorded |

Implications:

- Free plan means **no automatic backups** and **no PITR**.
- Free projects can pause after about 7 days of low database activity. A paused project does not accept `pg_dump` connections until it is resumed.
- Nano compute and 6/60 connections are currently comfortable for 4–5 users.
- “No migrations recorded” is **not** proof that `0001`–`0005` are unapplied. This repository has no Supabase CLI migration-history table. Schema was historically applied through the SQL editor. Verify with the read-only checks in section D before any migration is considered.

Live production re-check on 27 December 2026, after the owner confirmation:

- `/` and `/app/dashboard` still return `x-vercel-id: bom1::iad1::…`
- Functions are still executing in `iad1` because the local region pin has not been deployed.

### A.2 Owner-confirmed Vercel environment

The owner verified these values directly from the Vercel dashboard:

| Item | Confirmed value |
| --- | --- |
| Project | `tasbih-track` |
| Plan | Hobby (Free) |
| Fluid Compute | Enabled |
| Current function region | `iad1` (US East) |
| Allowed function regions | One |
| Connected GitHub repository | `yasirsd/TasbihTrack` |

Implications:

- Hobby allows exactly one function region. The local pin uses a single region, `bom1`.
- Fluid Compute stays enabled in the dashboard. `vercel.json` does not set `fluid`, so the dashboard setting remains in control.
- The connected GitHub repository matches the local `origin`. Pushing `main` is still expected to deploy production, so this work stays local.
- The infrastructure mismatch is confirmed: functions run in `iad1`, the database is in Mumbai `ap-south-1`.

---

## B. Region alignment

| Item | Value |
| --- | --- |
| Confirmed database region | `ap-south-1` (Mumbai) |
| Confirmed Vercel plan | Hobby (Free), one function region |
| Fluid Compute | Enabled; leave enabled |
| Target Vercel function region | `bom1` (Mumbai) |
| Current dashboard / measured function region | `iad1` (US East) |
| Current measured edge for this client | `bom1` |

Official Vercel documentation confirms:

- `vercel.json` key `regions` overrides the project Function Region setting.
- Schema: `https://openapi.vercel.sh/vercel.json`.
- Hobby plans may select **any single region**, including `bom1`.
- Owner confirmed this project is Hobby and allowed function regions = one.
- Pro may use 3 regions; listing more than the plan allows fails the deployment.
- Static assets remain globally deployed; `regions` affects function execution.
- With Fluid Compute, `vercel.json` `regions` still overrides the dashboard function region. Fluid itself is not changed by this pin.

Local configuration, committed separately as `ef4cd56` and **not pushed**:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "regions": ["bom1"]
}
```

There was no previous `vercel.json`, so nothing existing was overwritten. The file lists one region only. It does not enable paid features, extra regions, or failover regions.

### Verification after a later approved deploy

1. Owner approves push/deploy.
2. Request `https://tasbih-track.vercel.app/app/dashboard`.
3. Confirm `x-vercel-id` second token is `bom1`.
4. Confirm the Vercel deployment summary lists Mumbai.

### Rollback

1. Revert the `vercel.json` commit, or set `"regions": ["iad1"]`.
2. Redeploy, or use Vercel Instant Rollback.
3. Confirm the second `x-vercel-id` token is again `iad1`.

Do not migrate the database to another region.

---

## C. Zero-additional-cost backup strategy

The owner intends to stay on free plans. Platform backups are unavailable. Per-user JSON export remains incomplete because it omits journey events.

### C.1 Manual logical backup

Preferred complete backup: PostgreSQL logical dump of the production database, taken by the owner on a trusted machine.

Use the **direct / non-pooling** connection. Do not put the URL or password in chat, Git, or agent logs.

```text
pg_dump --format=custom --no-owner --no-acl --file="%USERPROFILE%\1011-backups\1011-prod-YYYYMMDD.dump" --dbname="%BACKUP_DATABASE_URL%"
```

If `pg_dump` is unavailable, install PostgreSQL client tools or use the free Supabase CLI on the owner machine:

```text
supabase db dump --db-url "%BACKUP_DATABASE_URL%" -f schema.sql
supabase db dump --db-url "%BACKUP_DATABASE_URL%" -f data.sql --data-only --use-copy
```

A default Supabase CLI dump without `--data-only` does **not** include table data. Both schema and data are required.

The dump contains:

- `users`, including bcrypt password hashes
- `sessions` token hashes
- trackers, progress entries, journey events
- profile fields

Treat every dump as secret material.

### C.2 Encrypted automated backups

Zero-cost automation on the owner’s Windows machine:

1. Create folder `%USERPROFILE%\1011-backups` outside this git repository.
2. Store `BACKUP_DATABASE_URL` only in the owner’s private environment, never in the repo.
3. Schedule a daily Task Scheduler job that:
   - runs `pg_dump`
   - encrypts the dump with Windows-available AES, for example 7-Zip:
     `7z a -t7z -mhe=on -p"%BACKUP_ARCHIVE_PASSWORD%" 1011-prod-YYYYMMDD.7z 1011-prod-YYYYMMDD.dump`
   - deletes the unencrypted dump after the archive succeeds
4. Copy the encrypted archive to a second owner-controlled location: external drive or another offline disk.

Do not use GitHub, public cloud links, or chat to store dumps. Paid backup SaaS is out of scope.

If the PC is off at the scheduled time, run the job at next login. A weekly dump is the minimum; daily is better while the app is in active family use.

### C.3 Storage, retention, rotation

| Copy | Location | Retention |
| --- | --- | --- |
| Primary encrypted | Owner PC, outside the repo | 7 daily |
| Secondary encrypted | External drive / offline disk | 4 weekly + 3 monthly |
| GitHub / Vercel / chat | Never | None |

Keep the archive password in the owner’s password manager, separate from the dump files.

### C.4 Restore verification

Restore drills use an **isolated** database only. Never restore into production as a test.

1. Create a free non-production Postgres if the Free plan’s two-project limit allows, or use local Postgres.
2. Decrypt the archive on the owner machine.
3. Restore with `pg_restore` into the isolated database.
4. Compare table counts with the private count sheet from SQL block 15.
5. Confirm `tracker_events` exists after restore.
6. Do not load real family sessions into an agent-driven browser.

This Phase 2B session did **not** take a dump and did **not** run a restore drill. `pg_dump`, `psql`, and an isolated database are still absent on the development machine.

### C.5 Password hashes and personal data

- Dumps include password hashes, names, usernames, notes, and Dhikr history.
- Encrypt before the file leaves the dump folder.
- Do not open dumps in the editor during agent sessions.
- JSON exports from the app are secondary and incomplete.
- If a dump is ever exposed, rotate the database password and `SESSION_SECRET`, and ask users to change passwords.
- Phase 4 dumps also contain recovery-code digests, authenticator ciphertext, emergency-code digests and rate-limit hashes. After a restore, rotate `TASBIHTRACK_RECOVERY_SECRET` so previously active recovery codes cannot be reused. Keep `TASBIHTRACK_MFA_SECRET` unchanged unless the owner will re-enroll the authenticator.
- Production recovery also needs server-only `TASBIHTRACK_RECOVERY_SECRET`, `TASBIHTRACK_MFA_SECRET` and `TASBIHTRACK_APP_OWNER_USER_ID`. Never expose those names through `NEXT_PUBLIC_` variables.

### C.6 Immediate owner action

Until the first encrypted dump exists, production data has **no backup**. Take that dump before any later production deploy, including the `bom1` region deploy.

---

## D. Read-only schema verification

File: `docs/sql/verify-schema-readonly.sql`

The owner should run each numbered block separately in the Supabase SQL Editor. The script returns catalog metadata and aggregate counts only. It does not select user rows, password hashes, session tokens, or tracker contents.

Expected highlights if `0001`–`0005` are fully applied:

| Check | Expected |
| --- | --- |
| Tables | `users`, `sessions`, `login_attempts`, `trackers`, `progress_entries`, `tracker_events` |
| Profile columns | `first_name`, `last_name`, `gender`, `avatar_config` |
| Composite FKs | `progress_entries_tracker_user_fk`, `tracker_events_tracker_user_fk` |
| RLS | enabled on all six tables |
| Policies | none |
| `anon` / `authenticated` grants | none |
| `0003`–`0005` leftover counts | all zeros |

Do not re-apply migrations from a dashboard “no migrations recorded” message alone.

The agent did not execute this SQL against production.

---

## E. Independent work completed in this phase

Authorized work that did not require production access:

- Environment reports updated with owner-confirmed Supabase and Vercel facts.
- `vercel.json` prepared and committed locally as a single-region `bom1` pin. Fluid Compute was left enabled.
- Free-plan backup strategy written.
- Read-only schema SQL prepared and parse-checked.
- `.gitignore` now ignores dump and backup artifacts.

Not done, because they still need owner action or a later approval:

- Production dump
- Restore drill
- Isolated performance baseline
- Push / deploy of `bom1`
- Auth refactor
- Password recovery implementation
- Schema migration

---

## F. Remaining blockers and owner decisions

1. Run `docs/sql/verify-schema-readonly.sql` and share pass/fail results, not row data.
2. Take the first encrypted production dump using section C.
3. Confirm Git auto-deploy of `main` in Vercel Git settings. The repository is connected; do not push until deploy is approved.
4. Approve a later push of the local `bom1` commit after the dump exists. Keep Fluid Compute enabled and keep a single function region.
5. Provide an isolated non-production database before authenticated timings or restore drills.
6. Keep paid add-ons off unless the owner later changes the free-plan decision.

---

## G. Progress

| Area | Result |
| --- | --- |
| Supabase project / plan / region / backups | Confirmed by owner |
| Vercel project / plan / Fluid / Git | Confirmed by owner: `tasbih-track`, Hobby, Fluid enabled, `yasirsd/TasbihTrack` |
| Function region target | `bom1` |
| Local `vercel.json` | Prepared, separate commit `ef4cd56`, not deployed |
| Production function region | Still `iad1`; mismatch confirmed |
| Backup strategy | Designed for Free plan, zero extra cost |
| Production dump / restore drill | Not performed |
| Schema SQL | Prepared, not executed against production |
| Push / deploy / production writes | Not performed |
