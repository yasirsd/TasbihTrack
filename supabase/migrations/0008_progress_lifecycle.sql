-- 1011 Tracker Phase 5C.1 — progress lifecycle refinements
--
-- Additive and safe to re-apply. Does not modify released migrations
-- 0001–0007. Local applyMigrations re-runs every file in order, so this
-- file restores the cycle-aware milestone index after 0001 recreates
-- the original uniqueness rule.
--
-- Changes:
--   • Journey events may record progress_corrected after an edit or delete.
--   • Milestone uniqueness includes a cycle so a genuine recompletion
--     after a correction can be recorded without duplicating history.

alter table public.tracker_events drop constraint if exists tracker_events_type_chk;
alter table public.tracker_events
  add constraint tracker_events_type_chk check (event_type in (
    'tracker_created',
    'starting_progress',
    'milestone_reached',
    'target_changed',
    'daily_target_changed',
    'paused',
    'resumed',
    'completed',
    'reopened',
    'archived',
    'restored',
    'note',
    'progress_corrected'
  ));

drop index if exists public.tracker_events_milestone_unique;
create unique index tracker_events_milestone_unique
  on public.tracker_events (
    tracker_id,
    (event_data->>'percent'),
    (event_data->>'targetAtTime'),
    (coalesce(event_data->>'cycle', '1'))
  )
  where event_type = 'milestone_reached';
