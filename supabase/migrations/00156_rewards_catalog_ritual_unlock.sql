-- Rewards catalog: add ritual_unlock type + ritual category.
--
-- Sub-spec H shipped 4 rituals (daily_look, weekly_playlist,
-- friday_watchlist, city_radar) auto-activated on the primary character.
-- Now we treat them as level-progression rewards: each ritual unlocks at
-- a specific relationship level, and the unlock surfaces in the Pulse
-- "Что впереди" feed and the level-up celebration card alongside the
-- existing photo_pack / mode_unlock rewards.
--
-- This migration only relaxes the two CHECK constraints — the catalog
-- INSERTs themselves come from the seed pipeline (rewards_catalog.json
-- → seed.sql → idempotent upsert via deploy_remote.sh, or via
-- mcp__supabase__execute_sql for direct apply).

ALTER TABLE public.rewards_catalog
  DROP CONSTRAINT IF EXISTS rewards_catalog_type_check;
ALTER TABLE public.rewards_catalog
  ADD  CONSTRAINT rewards_catalog_type_check
  CHECK (type IN (
    'mode_unlock',
    'photo_pack',
    'milestone_credits',
    'feature_unlock',
    'ritual_unlock'
  ));

ALTER TABLE public.rewards_catalog
  DROP CONSTRAINT IF EXISTS rewards_catalog_category_check;
ALTER TABLE public.rewards_catalog
  ADD  CONSTRAINT rewards_catalog_category_check
  CHECK (category IN ('photo', 'voice', 'style', 'ritual'));
