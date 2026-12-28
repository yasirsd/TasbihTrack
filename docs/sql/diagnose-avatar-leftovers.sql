-- 1011 Tracker — read-only avatar leftover diagnosis
--
-- Paste this entire file into the Supabase SQL Editor and run it once.
-- It returns one result table of aggregate counts only.
-- It does not write data, does not return user IDs, names, usernames,
-- avatar JSON, or any other personal values.
--
-- Use this after verify-schema-summary.sql check 11 reports FAIL.
-- Do not reapply migrations 0003-0005 from this result alone.

with categorized as (
  select
    count(*)::int as total_users,
    count(*) filter (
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
    )::int as leftover_total,
    count(*) filter (
      where gender = 'male' and avatar_config is null
    )::int as male_null_avatar,
    count(*) filter (
      where gender = 'male'
        and avatar_config is not null
        and (
          coalesce(avatar_config->>'version', '') <> '3'
          or coalesce(avatar_config->>'engine', '') <> 'dapvatar'
        )
    )::int as male_legacy_or_non_v3,
    count(*) filter (
      where gender = 'male'
        and avatar_config is not null
        and coalesce(avatar_config->>'version', '') = '3'
        and coalesce(avatar_config->>'engine', '') = 'dapvatar'
        and coalesce(avatar_config->>'characterId', '') <> 'male-karim-white'
    )::int as male_wrong_character,
    count(*) filter (
      where gender = 'female' and avatar_config is null
    )::int as female_null_avatar,
    count(*) filter (
      where gender = 'female'
        and avatar_config is not null
        and (
          coalesce(avatar_config->>'version', '') <> '3'
          or coalesce(avatar_config->>'engine', '') <> 'dapvatar'
        )
    )::int as female_legacy_or_non_v3,
    count(*) filter (
      where gender = 'female'
        and avatar_config is not null
        and coalesce(avatar_config->>'version', '') = '3'
        and coalesce(avatar_config->>'engine', '') = 'dapvatar'
        and coalesce(avatar_config->>'characterId', '') <> 'female-kulthum-white'
    )::int as female_wrong_character,
    count(*) filter (
      where (gender is null or gender = 'prefer_not_to_say')
        and avatar_config is not null
    )::int as neutral_with_avatar,
    count(*) filter (
      where avatar_config->>'postureId' in (
        'male-karim-white-14-bad-word',
        'female-kulthum-white-14-bad-word'
      )
    )::int as removed_bad_word_posture,
    count(*) filter (
      where gender is not null
        and gender not in ('male', 'female', 'prefer_not_to_say')
    )::int as unexpected_gender_value
  from public.users
)
select
  total_users as "Total users",
  leftover_total as "Leftover total",
  male_null_avatar as "Male null avatar",
  male_legacy_or_non_v3 as "Male legacy or non-v3",
  male_wrong_character as "Male wrong character",
  female_null_avatar as "Female null avatar",
  female_legacy_or_non_v3 as "Female legacy or non-v3",
  female_wrong_character as "Female wrong character",
  neutral_with_avatar as "Neutral with avatar",
  removed_bad_word_posture as "Removed bad-word posture",
  unexpected_gender_value as "Unexpected gender value"
from categorized;
