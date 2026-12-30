-- 1011 Tracker — consolidated read-only schema verification
--
-- Paste this entire file into the Supabase SQL Editor and run it once.
-- It returns one result table. It does not create objects, does not write
-- data, and does not return usernames, hashes, tokens, progress contents,
-- or other personal rows.
--
-- Keep docs/sql/verify-schema-readonly.sql for detailed diagnostics.
--
-- Status meanings:
--   PASS     expected catalog state is present
--   FAIL     required object, definition, or privilege check failed
--   WARNING  unexpected but non-blocking catalog state
--   UNKNOWN  optional object is absent, so the check cannot be completed

with
expected_tables(table_name) as (
  values
    ('users'),
    ('sessions'),
    ('login_attempts'),
    ('trackers'),
    ('progress_entries'),
    ('tracker_events')
),
present_tables as (
  select e.table_name, c.oid as table_oid, c.relrowsecurity, c.relforcerowsecurity
  from expected_tables e
  left join pg_namespace n on n.nspname = 'public'
  left join pg_class c
    on c.relnamespace = n.oid
   and c.relname = e.table_name
   and c.relkind = 'r'
),
table_stats as (
  select
    count(*)::int as expected_count,
    count(table_oid)::int as present_count
  from present_tables
),
expected_columns(table_name, column_name, udt_name) as (
  values
    ('users', 'id', 'uuid'),
    ('users', 'username', 'text'),
    ('users', 'username_normalized', 'text'),
    ('users', 'password_hash', 'text'),
    ('users', 'preferences', 'jsonb'),
    ('users', 'created_at', 'timestamptz'),
    ('users', 'updated_at', 'timestamptz'),
    ('users', 'first_name', 'text'),
    ('users', 'last_name', 'text'),
    ('users', 'gender', 'text'),
    ('users', 'avatar_config', 'jsonb'),
    ('sessions', 'id', 'uuid'),
    ('sessions', 'user_id', 'uuid'),
    ('sessions', 'token_hash', 'text'),
    ('sessions', 'user_agent', 'text'),
    ('sessions', 'created_at', 'timestamptz'),
    ('sessions', 'last_seen_at', 'timestamptz'),
    ('sessions', 'expires_at', 'timestamptz'),
    ('login_attempts', 'id', 'int8'),
    ('login_attempts', 'username_normalized', 'text'),
    ('login_attempts', 'attempted_at', 'timestamptz'),
    ('login_attempts', 'success', 'bool'),
    ('trackers', 'id', 'uuid'),
    ('trackers', 'user_id', 'uuid'),
    ('trackers', 'name', 'text'),
    ('trackers', 'arabic_text', 'text'),
    ('trackers', 'description', 'text'),
    ('trackers', 'target_count', 'int8'),
    ('trackers', 'daily_target', 'int8'),
    ('trackers', 'target_date', 'date'),
    ('trackers', 'status', 'tracker_status'),
    ('trackers', 'is_pinned', 'bool'),
    ('trackers', 'sort_order', 'int4'),
    ('trackers', 'started_at', 'timestamptz'),
    ('trackers', 'completed_at', 'timestamptz'),
    ('trackers', 'created_at', 'timestamptz'),
    ('trackers', 'updated_at', 'timestamptz'),
    ('trackers', 'deleted_at', 'timestamptz'),
    ('progress_entries', 'id', 'uuid'),
    ('progress_entries', 'user_id', 'uuid'),
    ('progress_entries', 'tracker_id', 'uuid'),
    ('progress_entries', 'amount', 'int8'),
    ('progress_entries', 'entry_date', 'date'),
    ('progress_entries', 'note', 'text'),
    ('progress_entries', 'created_at', 'timestamptz'),
    ('progress_entries', 'updated_at', 'timestamptz'),
    ('progress_entries', 'deleted_at', 'timestamptz'),
    ('tracker_events', 'id', 'uuid'),
    ('tracker_events', 'user_id', 'uuid'),
    ('tracker_events', 'tracker_id', 'uuid'),
    ('tracker_events', 'event_type', 'text'),
    ('tracker_events', 'event_data', 'jsonb'),
    ('tracker_events', 'occurred_at', 'timestamptz'),
    ('tracker_events', 'created_at', 'timestamptz')
),
column_eval as (
  select
    e.table_name,
    e.column_name,
    e.udt_name as expected_udt,
    c.udt_name as actual_udt
  from expected_columns e
  left join information_schema.columns c
    on c.table_schema = 'public'
   and c.table_name = e.table_name
   and c.column_name = e.column_name
),
column_stats as (
  select
    count(*)::int as expected_count,
    count(actual_udt)::int as present_count,
    count(*) filter (where actual_udt is not null and actual_udt <> expected_udt)::int as type_mismatch_count
  from column_eval
),
expected_constraints(table_name, constraint_name, constraint_type, expected_definition) as (
  values
    ('users', 'users_pkey', 'p', $def$PRIMARY KEY (id)$def$),
    ('users', 'users_username_normalized_key', 'u', $def$UNIQUE (username_normalized)$def$),
    ('users', 'users_username_len_chk', 'c', $def$CHECK (((char_length(username_normalized) >= 3) AND (char_length(username_normalized) <= 20)))$def$),
    ('users', 'users_username_shape_chk', 'c', $def$CHECK ((username_normalized ~ '^[a-z0-9_]+$'::text))$def$),
    ('users', 'users_gender_chk', 'c', $def$CHECK (((gender IS NULL) OR (gender = ANY (ARRAY['male'::text, 'female'::text, 'prefer_not_to_say'::text]))))$def$),
    ('users', 'users_first_name_len_chk', 'c', $def$CHECK (((first_name IS NULL) OR ((char_length(first_name) >= 1) AND (char_length(first_name) <= 60))))$def$),
    ('users', 'users_last_name_len_chk', 'c', $def$CHECK (((last_name IS NULL) OR ((char_length(last_name) >= 0) AND (char_length(last_name) <= 60))))$def$),
    ('sessions', 'sessions_pkey', 'p', $def$PRIMARY KEY (id)$def$),
    ('sessions', 'sessions_token_hash_key', 'u', $def$UNIQUE (token_hash)$def$),
    ('sessions', 'sessions_user_id_fkey', 'f', $def$FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE$def$),
    ('sessions', 'sessions_expires_after_created_chk', 'c', $def$CHECK ((expires_at > created_at))$def$),
    ('login_attempts', 'login_attempts_pkey', 'p', $def$PRIMARY KEY (id)$def$),
    ('trackers', 'trackers_pkey', 'p', $def$PRIMARY KEY (id)$def$),
    ('trackers', 'trackers_user_id_fkey', 'f', $def$FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE$def$),
    ('trackers', 'trackers_name_chk', 'c', $def$CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120)))$def$),
    ('trackers', 'trackers_target_chk', 'c', $def$CHECK ((target_count > 0))$def$),
    ('trackers', 'trackers_daily_target_chk', 'c', $def$CHECK (((daily_target IS NULL) OR (daily_target > 0)))$def$),
    ('trackers', 'trackers_id_user_key', 'u', $def$UNIQUE (id, user_id)$def$),
    ('progress_entries', 'progress_entries_pkey', 'p', $def$PRIMARY KEY (id)$def$),
    ('progress_entries', 'progress_entries_user_id_fkey', 'f', $def$FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE$def$),
    ('progress_entries', 'entries_amount_chk', 'c', $def$CHECK ((amount > 0))$def$),
    ('progress_entries', 'entries_note_chk', 'c', $def$CHECK (((note IS NULL) OR (char_length(note) <= 500)))$def$),
    ('progress_entries', 'progress_entries_tracker_user_fk', 'f', $def$FOREIGN KEY (tracker_id, user_id) REFERENCES trackers(id, user_id) ON DELETE CASCADE$def$),
    ('tracker_events', 'tracker_events_pkey', 'p', $def$PRIMARY KEY (id)$def$),
    ('tracker_events', 'tracker_events_user_id_fkey', 'f', $def$FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE$def$),
    ('tracker_events', 'tracker_events_type_chk', 'c', $def$CHECK ((event_type = ANY (ARRAY['tracker_created'::text, 'starting_progress'::text, 'milestone_reached'::text, 'target_changed'::text, 'daily_target_changed'::text, 'paused'::text, 'resumed'::text, 'completed'::text, 'reopened'::text, 'archived'::text, 'restored'::text, 'note'::text, 'progress_corrected'::text])))$def$),
    ('tracker_events', 'tracker_events_tracker_user_fk', 'f', $def$FOREIGN KEY (tracker_id, user_id) REFERENCES trackers(id, user_id) ON DELETE CASCADE$def$)
),
constraint_eval as (
  select
    e.table_name,
    e.constraint_name,
    e.constraint_type,
    e.expected_definition,
    con.oid as constraint_oid,
    con.contype as actual_type,
    pg_get_constraintdef(con.oid) as actual_definition,
    rel.relname as actual_table,
    n.nspname as actual_schema
  from expected_constraints e
  left join present_tables pt on pt.table_name = e.table_name
  left join pg_constraint con on con.conname = e.constraint_name
    and con.conrelid = pt.table_oid and con.convalidated
    and (con.contype <> 'f' or con.confrelid = (
      select table_oid from present_tables
      where table_name = case when e.constraint_name like '%tracker_user_fk' then 'trackers' else 'users' end
    ))
  left join pg_class rel on rel.oid = con.conrelid
  left join pg_namespace n on n.oid = rel.relnamespace
),
constraint_stats as (
  select
    count(*)::int as expected_count,
    count(*) filter (
      where constraint_oid is not null
        and actual_schema = 'public'
        and actual_table = table_name
        and actual_type = constraint_type
        and replace(actual_definition, 'REFERENCES public.', 'REFERENCES ') = expected_definition
    )::int as matched_count
  from constraint_eval
),
expected_indexes(table_name, index_name, must_be_unique, expected_definition) as (
  values
    ('sessions', 'sessions_user_id_idx', false, $def$btree (user_id)$def$),
    ('sessions', 'sessions_expires_at_idx', false, $def$btree (expires_at)$def$),
    ('login_attempts', 'login_attempts_lookup_idx', false, $def$btree (username_normalized, attempted_at DESC)$def$),
    ('trackers', 'trackers_user_active_idx', false, $def$btree (user_id, status, is_pinned DESC, sort_order) WHERE (deleted_at IS NULL)$def$),
    ('trackers', 'trackers_user_id_idx', false, $def$btree (user_id)$def$),
    ('progress_entries', 'entries_user_date_idx', false, $def$btree (user_id, entry_date DESC) WHERE (deleted_at IS NULL)$def$),
    ('progress_entries', 'entries_tracker_date_idx', false, $def$btree (tracker_id, entry_date DESC) WHERE (deleted_at IS NULL)$def$),
    ('progress_entries', 'entries_user_tracker_idx', false, $def$btree (user_id, tracker_id) WHERE (deleted_at IS NULL)$def$),
    ('tracker_events', 'tracker_events_tracker_idx', false, $def$btree (tracker_id, occurred_at DESC)$def$),
    ('tracker_events', 'tracker_events_user_idx', false, $def$btree (user_id, occurred_at DESC)$def$),
    ('tracker_events', 'tracker_events_milestone_unique', true, $def$btree (tracker_id, ((event_data ->> 'percent'::text)), ((event_data ->> 'targetAtTime'::text)), COALESCE((event_data ->> 'cycle'::text), '1'::text)) WHERE (event_type = 'milestone_reached'::text)$def$)
),
index_eval as (
  select
    e.table_name,
    e.index_name,
    e.must_be_unique,
    e.expected_definition,
    i.indexname as actual_name,
    i.tablename as actual_table,
    i.indexdef as actual_definition,
    idx.indisvalid,
    idx.indisunique
  from expected_indexes e
  left join pg_indexes i
    on i.schemaname = 'public'
   and i.indexname = e.index_name
  left join present_tables pt on pt.table_name = e.table_name
  left join pg_class ic on ic.relname = e.index_name and ic.relnamespace = (select oid from pg_namespace where nspname = 'public')
  left join pg_index idx on idx.indexrelid = ic.oid and idx.indrelid = pt.table_oid and idx.indisready
),
index_stats as (
  select
    count(*)::int as expected_count,
    count(*) filter (
      where actual_name is not null
        and actual_table = table_name
        and split_part(actual_definition, ' USING ', 2) = expected_definition
        and indisvalid is true
        and indisunique = must_be_unique
    )::int as matched_count
  from index_eval
),
rls_stats as (
  select
    count(table_oid)::int as evaluated_count,
    count(*) filter (where table_oid is not null and relrowsecurity is true)::int as enabled_count
  from present_tables
),
policy_stats as (
  select
    (select present_count from table_stats) as evaluated_tables,
    count(*)::int as policy_count
  from pg_policies p
  join expected_tables e on e.table_name = p.tablename
  where p.schemaname = 'public'
),
api_roles as (
  select rolname
  from pg_roles
  where rolname in ('anon', 'authenticated')
),
privilege_targets as (
  select pt.table_name, pt.table_oid
  from present_tables pt
  where pt.table_oid is not null
),
effective_api_privileges as (
  select
    r.rolname,
    t.table_name,
    priv.privilege_name
  from api_roles r
  cross join privilege_targets t
  cross join (
    values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
  ) as priv(privilege_name)
  where has_table_privilege(r.rolname, t.table_oid, priv.privilege_name)
     or case when priv.privilege_name in ('SELECT','UPDATE','INSERT','REFERENCES')
             then has_any_column_privilege(r.rolname, t.table_oid, priv.privilege_name)
             else false end
),
effective_public_privileges as (
  select
    t.table_name,
    priv.privilege_name
  from privilege_targets t
  cross join (
    values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
  ) as priv(privilege_name)
  where has_table_privilege('public', t.table_oid, priv.privilege_name)
     or case when priv.privilege_name in ('SELECT','UPDATE','INSERT','REFERENCES')
             then has_any_column_privilege('public', t.table_oid, priv.privilege_name)
             else false end
),
privilege_stats as (
  select
    (select count(*)::int from api_roles) as api_role_count,
    (select count(*)::int from privilege_targets) as evaluated_tables,
    (select count(*)::int from effective_api_privileges) as api_privilege_count,
    (select count(*)::int from effective_public_privileges) as public_privilege_count
),
expected_triggers(table_name, trigger_name) as (
  values
    ('users', 'users_touch'),
    ('trackers', 'trackers_touch'),
    ('progress_entries', 'entries_touch')
),
trigger_eval as (
  select
    e.table_name,
    e.trigger_name,
    t.trigger_name as actual_name
  from expected_triggers e
  left join information_schema.triggers t
    on t.trigger_schema = 'public'
   and t.event_object_table = e.table_name
   and t.trigger_name = e.trigger_name
),
trigger_stats as (
  select
    count(*)::int as expected_count,
    count(actual_name)::int as present_count
  from trigger_eval
),
enum_stats as (
  select
    count(*)::int as value_count,
    coalesce(string_agg(e.enumlabel, ',' order by e.enumsortorder), '') as labels
  from pg_type t
  join pg_namespace n on n.oid = t.typnamespace
  left join pg_enum e on e.enumtypid = t.oid
  where n.nspname = 'public'
    and t.typname = 'tracker_status'
),
avatar_prereq as (
  select
    exists (
      select 1 from present_tables where table_name = 'users' and table_oid is not null
    ) as users_present,
    (
      select count(*) = 3
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'users'
        and (column_name = 'id' or (column_name = 'gender' and data_type = 'text')
             or (column_name = 'avatar_config' and data_type = 'jsonb'))
    ) as columns_present
),
avatar_leftovers as (
  select
    case
      when not (select users_present and columns_present from avatar_prereq) then null
      when not (select has_table_privilege(table_oid, 'SELECT') and not row_security_active(table_oid)
                from present_tables where table_name = 'users') then null
      else (
        xpath(
          '/table/row/leftover/text()',
          query_to_xml(
            $q$
              select count(*)::int as leftover
              from public.users
              where (
                gender = 'male'
                and (
                  avatar_config is null
                  or coalesce(avatar_config->>'version', '') <> '3'
                  or coalesce(avatar_config->>'engine', '') <> 'dapvatar'
                  or coalesce(avatar_config->>'characterId', '') <> 'male-karim-white'
                )
              ) or (
                gender = 'female'
                and (
                  avatar_config is null
                  or coalesce(avatar_config->>'version', '') <> '3'
                  or coalesce(avatar_config->>'engine', '') <> 'dapvatar'
                  or coalesce(avatar_config->>'characterId', '') <> 'female-kulthum-white'
                )
              ) or (
                (gender is null or gender = 'prefer_not_to_say')
                and avatar_config is not null
              ) or (
                avatar_config->>'postureId' in (
                  'male-karim-white-14-bad-word',
                  'female-kulthum-white-14-bad-word'
                )
              )
            $q$,
            false,
            false,
            ''
          )
        )
      )[1]::text::int
    end as leftover_count
),
migration_catalog as (
  select c.oid, n.oid as schema_oid
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'supabase_migrations' and c.relname = 'schema_migrations'
    and c.relkind in ('r', 'p')
),
migration_history as (
  select case
    when not exists (select 1 from migration_catalog) then 'absent'
    when not exists (
      select 1 from migration_catalog m
      join pg_attribute a on a.attrelid = m.oid and a.attname = 'version' and not a.attisdropped
      where has_schema_privilege(m.schema_oid, 'USAGE') and has_table_privilege(m.oid, 'SELECT')
        and not row_security_active(m.oid)
    ) then 'unavailable'
    when (xpath('/table/row/recorded/text()', query_to_xml(
      'select exists(select 1 from supabase_migrations.schema_migrations where version is not null) as recorded',
      false, false, ''
    )))[1]::text::boolean then 'recorded'
    else 'empty'
  end as state
),
recovery_expected(table_name) as (
  values
    ('account_recovery_requests'),
    ('account_recovery_codes'),
    ('account_recovery_events'),
    ('owner_mfa'),
    ('owner_emergency_codes'),
    ('recovery_rate_events')
),
recovery_presence as (
  select
    count(*)::int as expected_count,
    count(c.oid)::int as present_count,
    count(*) filter (where c.oid is not null and c.relrowsecurity)::int as rls_count,
    (
      select count(*)::int
        from information_schema.columns col
       where col.table_schema = 'public'
         and col.table_name = 'owner_mfa'
         and col.column_name in ('replacement_secret_ciphertext', 'replacement_started_at')
    ) as replacement_columns
  from recovery_expected e
  left join pg_namespace n on n.nspname = 'public'
  left join pg_class c
    on c.relnamespace = n.oid
   and c.relname = e.table_name
   and c.relkind = 'r'
),
checks as (
  select
    1 as check_id,
    'Application tables' as check_name,
    case
      when (select expected_count from table_stats) = 0 then 'FAIL'
      when (select present_count from table_stats) = 0 then 'FAIL'
      when (select present_count from table_stats) = (select expected_count from table_stats) then 'PASS'
      else 'FAIL'
    end as status,
    case
      when (select present_count from table_stats) = 0 then
        'No application tables were found in schema public.'
      else
        format(
          '%s of %s expected application tables are present.',
          (select present_count from table_stats),
          (select expected_count from table_stats)
        )
    end as explanation,
    case
      when (select present_count from table_stats) = (select expected_count from table_stats)
        then 'None.'
      else 'Review docs/sql/verify-schema-readonly.sql blocks 1-2. Do not re-apply migrations until a backup exists and the detailed results are reviewed.'
    end as recommended_action

  union all
  select
    2,
    'Expected columns and types',
    case
      when (select expected_count from column_stats) = 0 then 'FAIL'
      when (select present_count from table_stats) = 0 then 'FAIL'
      when (select present_count from column_stats) = 0 then 'FAIL'
      when (select present_count from column_stats) = (select expected_count from column_stats)
       and (select type_mismatch_count from column_stats) = 0 then 'PASS'
      else 'FAIL'
    end,
    case
      when (select present_count from table_stats) = 0 then
        'Column checks could not evaluate any application tables.'
      else
        format(
          '%s of %s expected columns are present; %s type mismatches.',
          (select present_count from column_stats),
          (select expected_count from column_stats),
          (select type_mismatch_count from column_stats)
        )
    end,
    case
      when (select present_count from column_stats) = (select expected_count from column_stats)
       and (select type_mismatch_count from column_stats) = 0
        then 'None.'
      else 'Compare missing or mismatched columns with migrations 0001 and 0002 using the detailed verification script.'
    end

  union all
  select
    3,
    'Constraints on expected tables',
    case
      when (select expected_count from constraint_stats) = 0 then 'FAIL'
      when (select present_count from table_stats) = 0 then 'FAIL'
      when (select matched_count from constraint_stats) = 0 then 'FAIL'
      when (select matched_count from constraint_stats) = (select expected_count from constraint_stats) then 'PASS'
      else 'FAIL'
    end,
    case
      when (select present_count from table_stats) = 0 then
        'Constraint checks could not evaluate any application tables.'
      else
        format(
          '%s of %s expected constraints match schema, table, type, and definition.',
          (select matched_count from constraint_stats),
          (select expected_count from constraint_stats)
        )
    end,
    case
      when (select matched_count from constraint_stats) = (select expected_count from constraint_stats)
        then 'None.'
      else 'A matching constraint name is not enough. Confirm schema public, the expected table, and the constraint definition in detailed block 4.'
    end

  union all
  select
    4,
    'Indexes on expected tables',
    case
      when (select expected_count from index_stats) = 0 then 'FAIL'
      when (select present_count from table_stats) = 0 then 'FAIL'
      when (select matched_count from index_stats) = 0 then 'FAIL'
      when (select matched_count from index_stats) = (select expected_count from index_stats) then 'PASS'
      else 'FAIL'
    end,
    case
      when (select present_count from table_stats) = 0 then
        'Index checks could not evaluate any application tables.'
      else
        format(
          '%s of %s expected indexes match table, definition, and validity.',
          (select matched_count from index_stats),
          (select expected_count from index_stats)
        )
    end,
    case
      when (select matched_count from index_stats) = (select expected_count from index_stats)
        then 'None.'
      else 'Confirm each expected index is valid, unique where required, and defined on the expected table. See detailed blocks 6-7.'
    end

  union all
  select
    5,
    'Row level security enabled',
    case
      when (select evaluated_count from rls_stats) = 0 then 'FAIL'
      when (select enabled_count from rls_stats) = (select expected_count from table_stats)
       and (select evaluated_count from rls_stats) = (select expected_count from table_stats) then 'PASS'
      else 'FAIL'
    end,
    case
      when (select evaluated_count from rls_stats) = 0 then
        'RLS could not be evaluated because no application tables were found.'
      else
        format(
          'RLS is enabled on %s of %s application tables.',
          (select enabled_count from rls_stats),
          (select expected_count from table_stats)
        )
    end,
    case
      when (select enabled_count from rls_stats) = (select expected_count from table_stats)
       and (select evaluated_count from rls_stats) = (select expected_count from table_stats)
        then 'None.'
      else 'Enable RLS on every application table. Missing tables are a failure, not a pass.'
    end

  union all
  select
    6,
    'No RLS policies on application tables',
    case
      when (select evaluated_tables from policy_stats) = 0 then 'FAIL'
      when (select evaluated_tables from policy_stats) <> (select expected_count from table_stats) then 'FAIL'
      when (select policy_count from policy_stats) = 0 then 'PASS'
      else 'FAIL'
    end,
    case
      when (select evaluated_tables from policy_stats) = 0 then
        'Policy checks could not evaluate any application tables.'
      when (select evaluated_tables from policy_stats) <> (select expected_count from table_stats) then
        'Policy checks did not cover every application table.'
      else
        format('%s policies found on application tables.', (select policy_count from policy_stats))
    end,
    case
      when (select evaluated_tables from policy_stats) = (select expected_count from table_stats)
       and (select policy_count from policy_stats) = 0
        then 'None.'
      else 'Application tables should keep RLS enabled with zero policies. Review detailed block 9.'
    end

  union all
  select
    7,
    'Effective Data API privileges',
    case
      when (select evaluated_tables from privilege_stats) = 0 then 'FAIL'
      when (select evaluated_tables from privilege_stats) <> (select expected_count from table_stats) then 'FAIL'
      when (select public_privilege_count from privilege_stats) > 0 then 'FAIL'
      when (select api_privilege_count from privilege_stats) > 0 then 'FAIL'
      when (select api_role_count from privilege_stats) < 2 then 'WARNING'
      else 'PASS'
    end,
    case
      when (select evaluated_tables from privilege_stats) = 0 then
        'Privilege checks could not evaluate any application tables.'
      when (select public_privilege_count from privilege_stats) > 0
        or (select api_privilege_count from privilege_stats) > 0 then
        format(
          'Effective privileges found: %s API-role grants, %s PUBLIC grants.',
          (select api_privilege_count from privilege_stats),
          (select public_privilege_count from privilege_stats)
        )
      when (select api_role_count from privilege_stats) < 2 then
        'One or both API roles are absent. PUBLIC has no table privileges on the application tables.'
      else
        'anon, authenticated, and PUBLIC have no effective table or column data privileges, REFERENCES or TRIGGER on application tables.'
    end,
    case
      when (select evaluated_tables from privilege_stats) = (select expected_count from table_stats)
       and (select public_privilege_count from privilege_stats) = 0
       and (select api_privilege_count from privilege_stats) = 0
       and (select api_role_count from privilege_stats) = 2
        then 'None.'
      when (select api_role_count from privilege_stats) < 2
       and (select public_privilege_count from privilege_stats) = 0
        then 'On production Supabase, confirm anon and authenticated exist and still have no table privileges. Local Postgres without those roles is expected to warn.'
      else 'Revoke Data API and PUBLIC privileges. has_table_privilege() already includes inheritance and PUBLIC membership.'
    end

  union all
  select
    8,
    'updated_at triggers',
    case
      when (select expected_count from trigger_stats) = 0 then 'FAIL'
      when (select present_count from table_stats) = 0 then 'FAIL'
      when (select present_count from trigger_stats) = 0 then 'FAIL'
      when (select present_count from trigger_stats) = (select expected_count from trigger_stats) then 'PASS'
      else 'FAIL'
    end,
    format(
      '%s of %s expected updated_at triggers are present on the expected tables.',
      (select present_count from trigger_stats),
      (select expected_count from trigger_stats)
    ),
    case
      when (select present_count from trigger_stats) = (select expected_count from trigger_stats)
        then 'None.'
      else 'Restore users_touch, trackers_touch, and entries_touch from migration 0001.'
    end

  union all
  select
    9,
    'tracker_status enum',
    case
      when (select value_count from enum_stats) = 0 then 'FAIL'
      when (select labels from enum_stats) = 'active,paused,completed,archived' then 'PASS'
      else 'FAIL'
    end,
    case
      when (select value_count from enum_stats) = 0 then
        'Enum type public.tracker_status was not found.'
      else
        format('tracker_status values: %s.', (select labels from enum_stats))
    end,
    case
      when (select labels from enum_stats) = 'active,paused,completed,archived' then 'None.'
      else 'Restore public.tracker_status with active, paused, completed, archived.'
    end

  union all
  select
    10,
    'Optional Supabase CLI migration history',
    case when state = 'recorded' then 'PASS' else 'UNKNOWN' end,
    case state
      when 'absent' then 'Optional migration history is absent. SQL may have been applied by hand.'
      when 'unavailable' then 'Optional history is unreadable or lacks the version column.'
      when 'empty' then 'Optional history has no recorded versions.'
      else 'History contains version information. This does not establish which application migrations ran.'
    end,
    'Use the schema checks to verify the application objects independently.'
  from migration_history

  union all
  select
    11,
    'Avatar data-migration leftovers',
    case
      when not (select users_present and columns_present from avatar_prereq) then 'FAIL'
      when (select leftover_count from avatar_leftovers) is null then 'UNKNOWN'
      when (select leftover_count from avatar_leftovers) = 0 then 'PASS'
      else 'FAIL'
    end,
    case
      when not (select users_present from avatar_prereq) then
        'Avatar leftover check skipped row evaluation because public.users is missing.'
      when not (select columns_present from avatar_prereq) then
        'Avatar leftover check skipped row evaluation because gender or avatar_config is missing.'
      when (select leftover_count from avatar_leftovers) is null then 'Insufficient access to evaluate all rows.'
      else
        format(
          '%s user rows still need the 0003-0005 avatar data migrations. Counts only; no personal values returned.',
          (select leftover_count from avatar_leftovers)
        )
    end,
    case
      when (select leftover_count from avatar_leftovers) = 0 then 'None.'
      when not (select users_present and columns_present from avatar_prereq) then
        'Restore the users table and profile columns before reviewing avatar data migrations.'
      else 'Review migrations 0003-0005 only after a backup exists. This summary does not apply them.'
    end

  union all
  select
    12,
    'Account recovery tables',
    case
      when (select present_count from recovery_presence) = 0 then 'UNKNOWN'
      when (select present_count from recovery_presence) = (select expected_count from recovery_presence)
       and (select rls_count from recovery_presence) = (select expected_count from recovery_presence)
       and (select replacement_columns from recovery_presence) = 2
        then 'PASS'
      else 'FAIL'
    end,
    case
      when (select present_count from recovery_presence) = 0 then
        'Recovery tables are absent. Migration 0006 has not been applied.'
      else
        format(
          '%s of %s recovery tables are present; %s have RLS enabled; %s of 2 replacement columns are present.',
          (select present_count from recovery_presence),
          (select expected_count from recovery_presence),
          (select rls_count from recovery_presence),
          (select replacement_columns from recovery_presence)
        )
    end,
    case
      when (select present_count from recovery_presence) = 0 then
        'Apply supabase/migrations/0006_account_recovery.sql and 0007_owner_mfa_replacement.sql only after a verified backup and owner authorization.'
      when (select present_count from recovery_presence) = (select expected_count from recovery_presence)
       and (select rls_count from recovery_presence) = (select expected_count from recovery_presence)
       and (select replacement_columns from recovery_presence) = 2
        then 'None.'
      else 'Restore the missing recovery tables, apply 0007 if needed, and keep RLS enabled with no Data API policies.'
    end
)
select
  check_id as "Check ID",
  check_name as "Check name",
  status as "Status",
  explanation as "Explanation",
  recommended_action as "Recommended action"
from checks
order by check_id;
