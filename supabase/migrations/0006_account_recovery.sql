-- 1011 Tracker Phase 4 — owner-assisted account recovery.
--
-- Additive only. Existing users, sessions, trackers, progress entries,
-- and journey events are not rewritten.
--
-- Recovery codes, authenticator secrets, and emergency codes are stored
-- only as keyed digests or ciphertext. Plaintext values never belong in
-- these tables.
--
-- Safe to re-apply.

-- =====================================================================
-- RECOVERY REQUESTS
-- =====================================================================
create table if not exists public.account_recovery_requests (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.users(id) on delete cascade,
  status        text not null default 'pending',
  requested_at  timestamptz not null default now(),
  resolved_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint account_recovery_requests_status_chk check (
    status in ('pending', 'code_issued', 'dismissed', 'completed', 'expired')
  )
);

create unique index if not exists account_recovery_requests_open_user_idx
  on public.account_recovery_requests (user_id)
  where status in ('pending', 'code_issued');

create index if not exists account_recovery_requests_status_idx
  on public.account_recovery_requests (status, requested_at desc);

create index if not exists account_recovery_requests_user_idx
  on public.account_recovery_requests (user_id, requested_at desc);

-- =====================================================================
-- RECOVERY CODES (HMAC digest only)
-- =====================================================================
create table if not exists public.account_recovery_codes (
  id               uuid primary key default gen_random_uuid(),
  request_id       uuid not null references public.account_recovery_requests(id) on delete cascade,
  user_id          uuid not null references public.users(id) on delete cascade,
  code_digest      text not null,
  expires_at       timestamptz not null,
  consumed_at      timestamptz,
  revoked_at       timestamptz,
  failed_attempts  integer not null default 0,
  created_at       timestamptz not null default now(),
  constraint account_recovery_codes_digest_key unique (code_digest),
  constraint account_recovery_codes_attempts_chk check (failed_attempts between 0 and 5),
  constraint account_recovery_codes_expiry_chk check (expires_at > created_at)
);

create unique index if not exists account_recovery_codes_active_request_idx
  on public.account_recovery_codes (request_id)
  where consumed_at is null and revoked_at is null;

create index if not exists account_recovery_codes_user_idx
  on public.account_recovery_codes (user_id, created_at desc);

create index if not exists account_recovery_codes_expires_idx
  on public.account_recovery_codes (expires_at)
  where consumed_at is null and revoked_at is null;

-- =====================================================================
-- SANITIZED AUDIT EVENTS
-- =====================================================================
create table if not exists public.account_recovery_events (
  id             uuid primary key default gen_random_uuid(),
  event_type     text not null,
  user_id        uuid references public.users(id) on delete set null,
  request_id     uuid,
  actor_user_id  uuid,
  detail         jsonb not null default '{}'::jsonb,
  occurred_at    timestamptz not null default now(),
  constraint account_recovery_events_type_chk check (event_type in (
    'request_created',
    'request_dismissed',
    'code_issued',
    'code_revoked',
    'code_expired',
    'redeem_failed',
    'redeem_succeeded',
    'owner_mfa_enrolled',
    'owner_mfa_confirmed',
    'emergency_codes_issued',
    'emergency_code_used'
  ))
);

create index if not exists account_recovery_events_occurred_idx
  on public.account_recovery_events (occurred_at desc);

create index if not exists account_recovery_events_user_idx
  on public.account_recovery_events (user_id, occurred_at desc);

-- =====================================================================
-- OWNER AUTHENTICATOR
-- =====================================================================
create table if not exists public.owner_mfa (
  user_id            uuid primary key references public.users(id) on delete cascade,
  secret_ciphertext  text not null,
  pending            boolean not null default true,
  activated_at       timestamptz,
  last_totp_step     bigint,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- =====================================================================
-- OWNER EMERGENCY CODES (HMAC digest only)
-- =====================================================================
create table if not exists public.owner_emergency_codes (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.users(id) on delete cascade,
  code_digest  text not null,
  consumed_at  timestamptz,
  created_at   timestamptz not null default now(),
  constraint owner_emergency_codes_digest_key unique (code_digest)
);

create index if not exists owner_emergency_codes_user_idx
  on public.owner_emergency_codes (user_id)
  where consumed_at is null;

-- =====================================================================
-- PERSISTENT RATE LIMIT EVENTS
-- =====================================================================
create table if not exists public.recovery_rate_events (
  id            bigserial primary key,
  scope         text not null,
  subject_hash  text not null,
  success       boolean not null default false,
  created_at    timestamptz not null default now(),
  constraint recovery_rate_events_scope_chk check (scope in (
    'request_user',
    'request_ip',
    'redeem_ip',
    'owner_reauth'
  ))
);

create index if not exists recovery_rate_events_lookup_idx
  on public.recovery_rate_events (scope, subject_hash, created_at desc);

-- =====================================================================
-- updated_at
-- =====================================================================
do $$ begin
  create trigger account_recovery_requests_touch before update on public.account_recovery_requests
    for each row execute function public.touch_updated_at();
exception when duplicate_object then null; end $$;

do $$ begin
  create trigger owner_mfa_touch before update on public.owner_mfa
    for each row execute function public.touch_updated_at();
exception when duplicate_object then null; end $$;

-- =====================================================================
-- SECURITY: lock the Data API out of every recovery table.
-- =====================================================================
alter table public.account_recovery_requests  enable row level security;
alter table public.account_recovery_codes     enable row level security;
alter table public.account_recovery_events    enable row level security;
alter table public.owner_mfa                  enable row level security;
alter table public.owner_emergency_codes      enable row level security;
alter table public.recovery_rate_events       enable row level security;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.account_recovery_requests from anon';
    execute 'revoke all on public.account_recovery_codes    from anon';
    execute 'revoke all on public.account_recovery_events   from anon';
    execute 'revoke all on public.owner_mfa                 from anon';
    execute 'revoke all on public.owner_emergency_codes     from anon';
    execute 'revoke all on public.recovery_rate_events      from anon';
  end if;
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.account_recovery_requests from authenticated';
    execute 'revoke all on public.account_recovery_codes    from authenticated';
    execute 'revoke all on public.account_recovery_events   from authenticated';
    execute 'revoke all on public.owner_mfa                 from authenticated';
    execute 'revoke all on public.owner_emergency_codes     from authenticated';
    execute 'revoke all on public.recovery_rate_events      from authenticated';
  end if;
end $$;

-- Revoke Data API access only on the sequence owned by recovery_rate_events.id.
-- Unrelated sequences and their grants are left unchanged. The table owner
-- keeps the privileges required to insert recovery rate-limit events.
do $$
declare
  seq_name text;
  seq_schema text;
  seq_rel text;
begin
  seq_name := pg_get_serial_sequence('public.recovery_rate_events', 'id');
  if seq_name is null then
    raise exception 'recovery_rate_events.id sequence was not found';
  end if;
  select n.nspname, c.relname
    into seq_schema, seq_rel
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where c.oid = seq_name::regclass
     and c.relkind = 'S';
  if seq_rel is null or seq_schema is distinct from 'public' then
    raise exception 'recovery_rate_events.id sequence is not in schema public';
  end if;
  execute format('revoke all on sequence %I.%I from public', seq_schema, seq_rel);
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute format('revoke all on sequence %I.%I from anon', seq_schema, seq_rel);
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute format('revoke all on sequence %I.%I from authenticated', seq_schema, seq_rel);
  end if;
end $$;

comment on table public.account_recovery_requests is 'Server-only. Owner-assisted recovery requests. RLS on with no policies.';
comment on table public.account_recovery_codes    is 'Server-only. Stores HMAC(code) only. Plaintext codes are never persisted.';
comment on table public.account_recovery_events   is 'Server-only. Sanitized recovery audit. Never stores codes, hashes, or passwords.';
comment on table public.owner_mfa                 is 'Server-only. Encrypted authenticator secret for the application owner.';
comment on table public.owner_emergency_codes     is 'Server-only. Single-use owner emergency codes stored as HMAC digests.';
comment on table public.recovery_rate_events      is 'Server-only. Persistent recovery rate-limit log. Subjects are hashed.';
