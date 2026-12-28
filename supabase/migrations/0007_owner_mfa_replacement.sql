-- 1011 Tracker Phase 4A — owner authenticator replacement.
--
-- Additive only. The active authenticator stays in place until the
-- replacement secret is confirmed. Existing users, sessions, trackers,
-- progress entries, and journey events are not rewritten.
--
-- Safe to re-apply.

alter table public.owner_mfa
  add column if not exists replacement_secret_ciphertext text;

alter table public.owner_mfa
  add column if not exists replacement_started_at timestamptz;

alter table public.account_recovery_events
  drop constraint if exists account_recovery_events_type_chk;

alter table public.account_recovery_events
  add constraint account_recovery_events_type_chk check (event_type in (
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
    'emergency_code_used',
    'owner_mfa_replacement_started',
    'owner_mfa_replaced'
  ));

comment on column public.owner_mfa.replacement_secret_ciphertext is
  'Server-only. Encrypted pending replacement authenticator secret. The active secret remains until confirmation.';
