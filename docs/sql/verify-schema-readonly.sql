-- 1011 Tracker — read-only production schema verification
--
-- Run in Supabase SQL Editor as the owner.
-- Each numbered block is a separate query. Run one block at a time.
-- These statements read catalog metadata and aggregate counts only.
-- They do not return user rows, password hashes, session tokens, or
-- tracker contents.
--
-- Do NOT paste migration files into the editor as part of this check.
-- Do NOT re-apply 0001–0005 until the results have been reviewed.
--
-- Dashboard note: "No migrations recorded" usually means the optional
-- Supabase CLI history table is empty. This project applied SQL by hand,
-- so that dashboard field is not proof that 0001–0005 are missing.

-- =====================================================================
-- 1. Application tables present?
-- Expected: users, sessions, login_attempts, trackers,
--           progress_entries, tracker_events
-- =====================================================================
select
  t.table_name,
  t.table_type
from information_schema.tables t
where t.table_schema = 'public'
  and t.table_name in (
    'users',
    'sessions',
    'login_attempts',
    'trackers',
    'progress_entries',
    'tracker_events'
  )
order by t.table_name;

-- =====================================================================
-- 2. Columns and data types for application tables
-- =====================================================================
select
  c.table_name,
  c.ordinal_position,
  c.column_name,
  c.data_type,
  c.udt_name,
  c.is_nullable,
  c.column_default
from information_schema.columns c
where c.table_schema = 'public'
  and c.table_name in (
    'users',
    'sessions',
    'login_attempts',
    'trackers',
    'progress_entries',
    'tracker_events'
  )
order by c.table_name, c.ordinal_position;

-- =====================================================================
-- 3. Expected columns from migrations 0001 and 0002
-- Result rows are missing objects. Empty result = all present.
-- =====================================================================
with expected(table_name, column_name) as (
  values
    ('users', 'id'),
    ('users', 'username'),
    ('users', 'username_normalized'),
    ('users', 'password_hash'),
    ('users', 'preferences'),
    ('users', 'created_at'),
    ('users', 'updated_at'),
    ('users', 'first_name'),
    ('users', 'last_name'),
    ('users', 'gender'),
    ('users', 'avatar_config'),
    ('sessions', 'id'),
    ('sessions', 'user_id'),
    ('sessions', 'token_hash'),
    ('sessions', 'user_agent'),
    ('sessions', 'created_at'),
    ('sessions', 'last_seen_at'),
    ('sessions', 'expires_at'),
    ('login_attempts', 'id'),
    ('login_attempts', 'username_normalized'),
    ('login_attempts', 'attempted_at'),
    ('login_attempts', 'success'),
    ('trackers', 'id'),
    ('trackers', 'user_id'),
    ('trackers', 'name'),
    ('trackers', 'arabic_text'),
    ('trackers', 'description'),
    ('trackers', 'target_count'),
    ('trackers', 'daily_target'),
    ('trackers', 'target_date'),
    ('trackers', 'status'),
    ('trackers', 'is_pinned'),
    ('trackers', 'sort_order'),
    ('trackers', 'started_at'),
    ('trackers', 'completed_at'),
    ('trackers', 'created_at'),
    ('trackers', 'updated_at'),
    ('trackers', 'deleted_at'),
    ('progress_entries', 'id'),
    ('progress_entries', 'user_id'),
    ('progress_entries', 'tracker_id'),
    ('progress_entries', 'amount'),
    ('progress_entries', 'entry_date'),
    ('progress_entries', 'note'),
    ('progress_entries', 'created_at'),
    ('progress_entries', 'updated_at'),
    ('progress_entries', 'deleted_at'),
    ('tracker_events', 'id'),
    ('tracker_events', 'user_id'),
    ('tracker_events', 'tracker_id'),
    ('tracker_events', 'event_type'),
    ('tracker_events', 'event_data'),
    ('tracker_events', 'occurred_at'),
    ('tracker_events', 'created_at')
)
select e.table_name, e.column_name, 'MISSING' as status
from expected e
left join information_schema.columns c
  on c.table_schema = 'public'
 and c.table_name = e.table_name
 and c.column_name = e.column_name
where c.column_name is null
order by e.table_name, e.column_name;

-- =====================================================================
-- 4. Constraints, including composite owner foreign keys
-- =====================================================================
select
  n.nspname as schema_name,
  rel.relname as table_name,
  con.conname as constraint_name,
  case con.contype
    when 'p' then 'primary_key'
    when 'u' then 'unique'
    when 'f' then 'foreign_key'
    when 'c' then 'check'
    else con.contype::text
  end as constraint_type,
  pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class rel on rel.oid = con.conrelid
join pg_namespace n on n.oid = rel.relnamespace
where n.nspname = 'public'
  and rel.relname in (
    'users',
    'sessions',
    'login_attempts',
    'trackers',
    'progress_entries',
    'tracker_events'
  )
order by rel.relname, constraint_type, con.conname;

-- =====================================================================
-- 5. Expected named constraints from 0001 and 0002
-- Empty result = all present.
-- =====================================================================
with expected(constraint_name) as (
  values
    ('users_username_normalized_key'),
    ('users_username_len_chk'),
    ('users_username_shape_chk'),
    ('users_gender_chk'),
    ('users_first_name_len_chk'),
    ('users_last_name_len_chk'),
    ('sessions_expires_after_created_chk'),
    ('trackers_name_chk'),
    ('trackers_target_chk'),
    ('trackers_daily_target_chk'),
    ('trackers_id_user_key'),
    ('entries_amount_chk'),
    ('entries_note_chk'),
    ('progress_entries_tracker_user_fk'),
    ('tracker_events_type_chk'),
    ('tracker_events_tracker_user_fk')
)
select e.constraint_name, 'MISSING' as status
from expected e
left join pg_constraint con on con.conname = e.constraint_name
where con.oid is null
order by e.constraint_name;

-- =====================================================================
-- 6. Indexes
-- =====================================================================
select
  schemaname,
  tablename,
  indexname,
  indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in (
    'users',
    'sessions',
    'login_attempts',
    'trackers',
    'progress_entries',
    'tracker_events'
  )
order by tablename, indexname;

-- =====================================================================
-- 7. Expected indexes from 0001
-- Empty result = all present.
-- =====================================================================
with expected(indexname) as (
  values
    ('sessions_user_id_idx'),
    ('sessions_expires_at_idx'),
    ('login_attempts_lookup_idx'),
    ('trackers_user_active_idx'),
    ('trackers_user_id_idx'),
    ('entries_user_date_idx'),
    ('entries_tracker_date_idx'),
    ('entries_user_tracker_idx'),
    ('tracker_events_tracker_idx'),
    ('tracker_events_user_idx'),
    ('tracker_events_milestone_unique')
)
select e.indexname, 'MISSING' as status
from expected e
left join pg_indexes i
  on i.schemaname = 'public'
 and i.indexname = e.indexname
where i.indexname is null
order by e.indexname;

-- =====================================================================
-- 8. RLS status. Expected: relrowsecurity = true for every app table.
-- =====================================================================
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in (
    'users',
    'sessions',
    'login_attempts',
    'trackers',
    'progress_entries',
    'tracker_events'
  )
order by c.relname;

-- =====================================================================
-- 9. RLS policies. Expected: zero policies on application tables.
-- =====================================================================
select
  schemaname,
  tablename,
  policyname,
  cmd,
  roles
from pg_policies
where schemaname = 'public'
  and tablename in (
    'users',
    'sessions',
    'login_attempts',
    'trackers',
    'progress_entries',
    'tracker_events'
  )
order by tablename, policyname;

-- =====================================================================
-- 10. Table grants for Data API roles.
-- Expected: no SELECT/INSERT/UPDATE/DELETE for anon or authenticated.
-- =====================================================================
select
  grantee,
  table_name,
  privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in (
    'users',
    'sessions',
    'login_attempts',
    'trackers',
    'progress_entries',
    'tracker_events'
  )
  and grantee in ('anon', 'authenticated', 'public')
order by table_name, grantee, privilege_type;

-- =====================================================================
-- 11. updated_at triggers from 0001
-- =====================================================================
select
  event_object_table as table_name,
  trigger_name,
  action_timing,
  event_manipulation
from information_schema.triggers
where trigger_schema = 'public'
  and event_object_table in ('users', 'trackers', 'progress_entries')
order by event_object_table, trigger_name;

-- =====================================================================
-- 12. Enum type used by trackers.status
-- =====================================================================
select
  t.typname as enum_name,
  e.enumlabel as enum_value,
  e.enumsortorder
from pg_type t
join pg_enum e on e.enumtypid = t.oid
join pg_namespace n on n.oid = t.typnamespace
where n.nspname = 'public'
  and t.typname = 'tracker_status'
order by e.enumsortorder;

-- =====================================================================
-- 13. Optional CLI migration history.
-- If this errors with "relation does not exist", that matches a project
-- that never used supabase db push. It does not prove 0001–0005 are absent.
-- =====================================================================
select
  version,
  name
from supabase_migrations.schema_migrations
order by version;

-- =====================================================================
-- 14. Aggregate-only checks for data migrations 0003–0005.
-- Returns counts, not user rows or avatar JSON.
-- After 0003–0005, every count below should be 0.
-- If users/avatar_config is missing, skip this block.
-- =====================================================================
select
  count(*) filter (
    where gender = 'male'
      and (
        avatar_config is null
        or coalesce(avatar_config->>'version', '') <> '3'
        or coalesce(avatar_config->>'engine', '') <> 'dapvatar'
        or coalesce(avatar_config->>'characterId', '') <> 'male-karim-white'
      )
  ) as male_noncanonical_avatar_count,
  count(*) filter (
    where gender = 'female'
      and (
        avatar_config is null
        or coalesce(avatar_config->>'version', '') <> '3'
        or coalesce(avatar_config->>'engine', '') <> 'dapvatar'
        or coalesce(avatar_config->>'characterId', '') <> 'female-kulthum-white'
      )
  ) as female_noncanonical_avatar_count,
  count(*) filter (
    where (gender is null or gender = 'prefer_not_to_say')
      and avatar_config is not null
  ) as neutral_with_avatar_count,
  count(*) filter (
    where avatar_config->>'postureId' in (
      'male-karim-white-14-bad-word',
      'female-kulthum-white-14-bad-word'
    )
  ) as removed_bad_word_posture_count
from public.users;

-- =====================================================================
-- 15. Private row-count sheet for backup verification.
-- Counts only. Do not export this result into git or chat if you prefer
-- to keep even counts private; store them with the encrypted dump.
-- =====================================================================
select 'users' as table_name, count(*) as row_count from public.users
union all
select 'sessions', count(*) from public.sessions
union all
select 'login_attempts', count(*) from public.login_attempts
union all
select 'trackers', count(*) from public.trackers
union all
select 'progress_entries', count(*) from public.progress_entries
union all
select 'tracker_events', count(*) from public.tracker_events
order by table_name;

-- =====================================================================
-- 16. Account recovery tables (Phase 4 / 4A).
-- Expected after 0006: six server-only tables with RLS enabled.
-- Expected after 0007: owner_mfa replacement columns.
-- Absent tables mean 0006 has not been applied. Counts only.
-- =====================================================================
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  case
    when c.relname <> 'owner_mfa' then true
    else exists (
      select 1
        from information_schema.columns col
       where col.table_schema = 'public'
         and col.table_name = 'owner_mfa'
         and col.column_name = 'replacement_secret_ciphertext'
    ) and exists (
      select 1
        from information_schema.columns col
       where col.table_schema = 'public'
         and col.table_name = 'owner_mfa'
         and col.column_name = 'replacement_started_at'
    )
  end as replacement_ready
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in (
    'account_recovery_requests',
    'account_recovery_codes',
    'account_recovery_events',
    'owner_mfa',
    'owner_emergency_codes',
    'recovery_rate_events'
  )
order by c.relname;
