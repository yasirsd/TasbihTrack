-- 1011 Tracker — read-only recovery migration preflight and verification.
--
-- Paste this entire file into the Supabase SQL Editor. Run it once before
-- migration 0006 and once after migration 0007. It returns counts only.
-- It does not write data and does not return personal rows.

with recovery_expected(table_name) as (
  values
    ('account_recovery_requests'),
    ('account_recovery_codes'),
    ('account_recovery_events'),
    ('owner_mfa'),
    ('owner_emergency_codes'),
    ('recovery_rate_events')
),
recovery_tables as (
  select c.oid, c.relname, c.relrowsecurity
    from recovery_expected e
    join pg_namespace n on n.nspname = 'public'
    join pg_class c on c.relnamespace = n.oid and c.relname = e.table_name and c.relkind = 'r'
),
api_roles(rolname) as (
  select rolname::text from pg_roles where rolname in ('anon', 'authenticated')
  union all select 'public'
),
facts as (
  select 1 as id, 'Recovery tables' as item,
         (select count(*) from recovery_tables)::int as actual, 0 as before_expected, 6 as after_expected
  union all select 2, 'Recovery tables with RLS',
         (select count(*) from recovery_tables where relrowsecurity)::int, 0, 6
  union all select 3, 'Recovery columns',
         (select count(*) from information_schema.columns c
            join recovery_expected e on e.table_name = c.table_name
           where c.table_schema = 'public')::int, 0, 42
  union all select 4, 'Recovery constraints',
         (select count(*) from pg_constraint k join recovery_tables t on t.oid = k.conrelid
           where k.contype in ('p', 'u', 'f', 'c'))::int, 0, 19
  union all select 5, 'Recovery indexes',
         (select count(*) from pg_index i join recovery_tables t on t.oid = i.indrelid where i.indisvalid)::int, 0, 18
  union all select 6, 'Recovery updated_at triggers',
         (select count(*) from pg_trigger g join recovery_tables t on t.oid = g.tgrelid where not g.tgisinternal)::int, 0, 2
  union all select 7, 'Replacement columns',
         (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'owner_mfa'
             and ((column_name = 'replacement_secret_ciphertext' and udt_name = 'text')
               or (column_name = 'replacement_started_at' and udt_name = 'timestamptz'))
             and is_nullable = 'YES')::int, 0, 2
  union all select 8, 'Replacement event types allowed',
         (select count(*) from pg_constraint k join recovery_tables t on t.oid = k.conrelid
           where k.conname = 'account_recovery_events_type_chk'
             and pg_get_constraintdef(k.oid) like '%owner_mfa_replacement_started%'
             and pg_get_constraintdef(k.oid) like '%owner_mfa_replaced%')::int, 0, 1
  union all select 9, 'Recovery RLS policies',
         (select count(*) from pg_policy p join recovery_tables t on t.oid = p.polrelid)::int, 0, 0
  union all select 10, 'Data API grants on recovery tables',
         (select count(*) from recovery_tables t cross join api_roles r
           where has_table_privilege(r.rolname, t.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              or has_any_column_privilege(r.rolname, t.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))::int, 0, 0
  union all select 11, 'touch_updated_at function',
         (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'touch_updated_at')::int, 1, 1
  union all select 12, 'Recovery rows',
         coalesce((select sum((xpath('/table/row/n/text()', query_to_xml(
             format('select count(*) as n from public.%I', t.relname), false, false, '')))[1]::text::int)
           from recovery_tables t), 0)::int, 0, 0
  union all select 17, 'Recovery rate sequence owned by recovery_rate_events.id',
         (
           select count(*)::int
             from pg_class seq
             join pg_namespace n on n.oid = seq.relnamespace
             join pg_depend d on d.objid = seq.oid and d.deptype in ('a', 'i')
             join pg_class tbl on tbl.oid = d.refobjid
             join pg_namespace tn on tn.oid = tbl.relnamespace
             join pg_attribute a on a.attrelid = tbl.oid and a.attnum = d.refobjsubid
            where seq.relkind = 'S'
              and n.nspname = 'public'
              and tn.nspname = 'public'
              and tbl.relname = 'recovery_rate_events'
              and a.attname = 'id'
              and not a.attisdropped
         ), 0, 1
  union all select 18, 'Data API and PUBLIC privileges on recovery sequence',
         (
           select count(*)::int
             from pg_class seq
             join pg_depend d on d.objid = seq.oid and d.deptype in ('a', 'i')
             join pg_class tbl on tbl.oid = d.refobjid
             join pg_namespace tn on tn.oid = tbl.relnamespace
             join pg_attribute a on a.attrelid = tbl.oid and a.attnum = d.refobjsubid
             cross join (
               values ('anon'), ('authenticated'), ('public')
             ) as r(rolname)
            where seq.relkind = 'S'
              and tn.nspname = 'public'
              and tbl.relname = 'recovery_rate_events'
              and a.attname = 'id'
              and not a.attisdropped
              and (r.rolname = 'public' or exists (select 1 from pg_roles where rolname = r.rolname))
              and has_sequence_privilege(r.rolname, seq.oid, 'USAGE, SELECT, UPDATE')
         ), 0, 0
),
stage as (
  select case
    when bool_and(actual = before_expected) then 'READY_FOR_MIGRATION'
    when bool_and(actual = after_expected) then 'MIGRATION_VERIFIED'
    else 'STOP_AND_REVIEW'
  end as state
  from facts
)
select id as "Check ID", item as "Check name", actual as "Actual",
       before_expected as "Before 0006", after_expected as "After 0007",
       (select state from stage) as "Stage"
  from facts
union all
select 13, 'Users (aggregate)', (select count(*)::int from public.users), null, null, 'RECORD'
union all
select 14, 'Trackers (aggregate)', (select count(*)::int from public.trackers), null, null, 'RECORD'
union all
select 15, 'Progress entries (aggregate)', (select count(*)::int from public.progress_entries), null, null, 'RECORD'
union all
select 16, 'Tracker events (aggregate)', (select count(*)::int from public.tracker_events), null, null, 'RECORD'
order by 1;
