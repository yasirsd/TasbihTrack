# 1011 Tracker · Production migration guide for account recovery

30 December 2026 · Owner-operated · Not yet authorized

This guide moves production from migrations `0001`–`0005` to `0007`. Each production step needs the owner's separate authorization. Nothing in this guide has been run against production.

Keep passwords, passphrases, connection strings, the owner UUID, authenticator keys and emergency codes private. Do not paste them into chat, GitHub or screenshots.

## 1. Order of operations

1. Confirm the local checkout is on `main` at the reviewed release commit and that GitHub `main` is still `abf9e4c6abc906b64a3c33ae216a6b3a6699005f`.
2. Choose a quiet time and ask family members to pause recording progress until the migration is verified.
3. Make sure the isolated local PostgreSQL cluster is running on `127.0.0.1:55432`. If it is stopped, run `npm.cmd run db:dev`. The backup command uses this cluster for its disposable restore test.
4. Take a fresh encrypted production backup with `npm.cmd run db:backup:production`. Confirm `Backup mode: production`, match the printed target to the Supabase dashboard, enter the database password at the PostgreSQL prompt, and enter a new backup passphrase twice. Continue only when the archive is named `1011-prod-*.dump.enc`, integrity passes and the isolated restoration passes.
5. Run the pre-migration read-only checks in section 2.
6. In the Supabase SQL Editor for the production project, paste the whole of `supabase/migrations/0006_account_recovery.sql` and run it once. Wait for success.
7. In a new SQL Editor query, paste the whole of `supabase/migrations/0007_owner_mfa_replacement.sql` and run it once. Wait for success.
8. Run the post-migration read-only verification in section 3.
9. Identify the owner UUID privately using section 6.
10. Add the three owner environment variables from section 5 to the Vercel Production environment.
11. Push the reviewed `main` commit and let the production deployment finish.
12. Confirm the site loads, protected routes redirect when signed out, `/sw.js` reports `1011-v9`, and function responses use `bom1`.
13. Enroll the owner authenticator using section 7.
14. Confirm a non-owner account does not see Account Management.
15. Record the new deployment and keep the previous one as the rollback target.

Do not re-run `0001`–`0005`. Do not deploy the new application before both migrations are verified.

## 2. Pre-migration read-only checks

Run each file separately in the Supabase SQL Editor.

`docs/sql/verify-schema-summary.sql`

| Check | Expected before migration |
| --- | --- |
| 1–9 | PASS |
| 10 optional migration history | UNKNOWN is acceptable |
| 11 avatar leftovers | The previously deferred single leftover is acceptable. Stop if the count has grown |
| 12 account recovery tables | UNKNOWN, recovery tables are absent |

`docs/sql/verify-recovery-migration.sql`

- Checks 1–12, 17 and 18 must show `READY_FOR_MIGRATION`.
- Check 17, recovery sequence ownership, must be 0 before migration.
- Check 18, Data API and PUBLIC privileges on the recovery sequence, must be 0.
- Write down the four aggregate counts in checks 13–16. Compare them with the counts from the fresh backup's isolated restore.

## 3. Post-migration read-only verification

Run both files again before deploying.

- `docs/sql/verify-schema-summary.sql`: checks 1–9 and 12 PASS. Checks 10 and 11 unchanged from before migration.
- `docs/sql/verify-recovery-migration.sql`: checks 1–12, 17 and 18 show `MIGRATION_VERIFIED`.
- Check 17 must be 1. The sequence owned by `recovery_rate_events.id` is present.
- Check 18 must be 0. `anon`, `authenticated` and `PUBLIC` have no effective privileges on that sequence.
- Checks 13–16 should match the values recorded before migration. A small increase is possible if someone recorded progress. Any decrease is a stop condition.

Run this verification before the new application is deployed. After deployment, recovery activity creates rows and check 12 of this file will no longer be zero.

## 4. Expected schema counts

| Object | Before `0006` | After `0007` |
| --- | --- | --- |
| Core application tables | 6 | 6 |
| Core columns | 54 | 54 |
| Core constraints | 27 | 27 |
| Expected core indexes | 11 | 11 |
| Core tables with RLS | 6 | 6 |
| Core RLS policies | 0 | 0 |
| Core `updated_at` triggers | 3 | 3 |
| `tracker_status` values | 4 | 4 |
| Recovery tables | 0 | 6 |
| Recovery tables with RLS | 0 | 6 |
| Recovery columns | 0 | 42 |
| Recovery constraints | 0 | 19 |
| Recovery indexes | 0 | 18 |
| Recovery `updated_at` triggers | 0 | 2 |
| Replacement columns on `owner_mfa` | 0 | 2 |
| Replacement event types allowed | 0 | 1 constraint |
| Recovery RLS policies | 0 | 0 |
| Data API grants on recovery tables | 0 | 0 |
| Recovery rows | 0 | 0 |
| Sequence owned by `recovery_rate_events.id` | 0 | 1 |
| Data API and PUBLIC privileges on that sequence | 0 | 0 |
| Tables in an encrypted backup | 6 | 12 |

Migration `0006` revokes privileges only on the sequence owned by `public.recovery_rate_events.id`. It resolves that sequence with `pg_get_serial_sequence`. Unrelated sequences and their grants are left unchanged. The database owner can still insert recovery rate-limit events.

## 5. Required owner environment variables

Set these in Vercel for Production only. Mark the two secrets as sensitive. Leave `POSTGRES_URL` and `SESSION_SECRET` as they are.

| Name | Value |
| --- | --- |
| `TASBIHTRACK_APP_OWNER_USER_ID` | The existing owner account UUID from section 6 |
| `TASBIHTRACK_RECOVERY_SECRET` | A new random secret of at least 32 characters |
| `TASBIHTRACK_MFA_SECRET` | A second, different random secret of at least 32 characters |

Generate each secret separately in a private terminal:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Store both secrets in the owner's password manager and clear the terminal afterwards. Never use a `NEXT_PUBLIC_` prefix and never reuse the local development values. If any of the three is missing or invalid, recovery stays disabled.

## 6. Secure owner UUID identification

1. Sign in to the live application as the intended owner and confirm the exact username used to sign in.
2. Open the Supabase SQL Editor privately. Do not share the screen.
3. Run this read-only query, replacing the placeholder with that username in lowercase:

```sql
select id, username_normalized, created_at
  from public.users
 where username_normalized = 'OWNER_USERNAME';
```

4. Confirm exactly one row is returned and that the username and creation date match the owner's account.
5. Copy only the `id` value directly into the Vercel `TASBIHTRACK_APP_OWNER_USER_ID` field.
6. Clear the SQL Editor query and the clipboard. Do not save the query or write the UUID into the repository.

Do not create a new user for the owner role.

## 7. Authenticator enrollment

1. Install an authenticator app on the owner's phone.
2. Sign in to the deployed application as the owner and open Profile.
3. Under Account Management, find "Protect recovery with an authenticator".
4. Enter the owner password and tap Start enrollment.
5. Tap Open in authenticator, or enter the displayed setup key manually in the authenticator app.
6. Enter the current 6-digit code and tap Confirm authenticator.
7. Write down or store the eight emergency codes offline. They are shown only once.
8. Tap I saved these codes. Replace authenticator should now be visible.
9. Wait for the next 30-second code before issuing a recovery code.

If the authenticator is later lost, Replace authenticator needs the owner password and one unused emergency code. That code is used immediately, even if replacement is cancelled. Finish within 15 minutes in the same signed-in session.

## 8. Rollback procedure

1. In Vercel, roll back production to the deployment for commit `abf9e4c6abc906b64a3c33ae216a6b3a6699005f` (GitHub deployment `8895923588`).
2. Confirm the site loads and sign-in works on that deployment.
3. Leave the recovery tables and replacement columns in place. The previous application ignores them.
4. If any recovery codes were issued, revoke them in the SQL Editor:

```sql
update public.account_recovery_codes
   set revoked_at = now()
 where consumed_at is null and revoked_at is null;
```

5. After the previous application is live, remove the three owner environment variables from Vercel if recovery should stay off.
6. Do not drop recovery tables during an emergency rollback. Restore the pre-migration backup only for a confirmed data-loss incident, with separate authorization.

Passwords that were reset before rollback remain the new passwords.

## 9. Stop immediately if

- GitHub `main` is no longer `abf9e4c`, or the local commit differs from the reviewed release.
- The backup mode is not production, the target does not match the dashboard, or the archive name starts with `1011-local-`.
- Backup integrity or the isolated restoration fails.
- Any pre-migration check differs from section 2, including any existing recovery table.
- `0006` or `0007` reports an error. Do not continue to the next step.
- Any post-migration check differs from section 3, the recovery sequence is missing, API or PUBLIC privileges remain on that sequence, or a core aggregate count decreases.
- The owner lookup returns anything other than exactly one expected row.
- A secret or the owner UUID is exposed. Rotate the exposed secret before continuing.
- The deployment fails, the region is not `bom1`, or sign-in or progress recording breaks.
- Account Management is missing for the owner or visible to a non-owner.
- Authenticator enrollment fails repeatedly.

After a stop, keep the current state, do not retry blindly, and review the sanitized error. Use the rollback procedure if the new application is already live.
