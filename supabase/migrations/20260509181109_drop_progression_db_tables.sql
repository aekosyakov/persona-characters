-- Cleanup 2026-05-09: progression catalog moved to JSON bundles
-- (`supabase/functions/_shared/progression/{personality}.json`). All edge
-- functions now read from JSON; these DB tables are no longer queried at
-- runtime. Drop them to keep the schema honest.
--
-- Kept:
--   - character_rewards_flavor — genuinely per-character override data
--   - character_photo_chip_flavor — genuinely per-character chip overrides
--
-- If we ever need to roll back progression changes, the JSON files are in
-- git history. The DB rows that were here are recoverable from
-- `scripts/_progression_bundles/` and `supabase/functions/_shared/progression/`
-- snapshots.
--
-- mode_metadata + photo_packs were created today (2026-05-09) and never
-- queried in production — only the path under construction. Safe to drop.
-- rewards_catalog has been live but with all readers migrated, and no FK
-- references it (reward_ids in user_level_up_events is text[], no FK).

DROP TABLE IF EXISTS public.mode_metadata CASCADE;
DROP TABLE IF EXISTS public.photo_packs CASCADE;
DROP TABLE IF EXISTS public.rewards_catalog CASCADE;
