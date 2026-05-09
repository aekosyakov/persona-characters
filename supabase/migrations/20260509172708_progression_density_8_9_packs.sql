-- Density bump 2026-05-09 (round 2): from 6 → 8-9 thematic packs per
-- personality. Achieved by sharing existing packs more aggressively (no new
-- rows) and shuffling levels to preserve the one-reward-per-level-per-
-- personality invariant.
--
-- Target schedule (verified pre-migration in scripts/_progression_bundles
-- after this lands):
--   supportive: 8 packs at L4/7/11/18/28/32/37/45
--   mysterious: 8 packs at L4/7/11/18/28/37/41/45
--   intellectual: 8 packs at L4/7/11/18/28/32/37/45
--   provocative: 9 packs at L4/7/11/18/28/32/41/45/46
-- Plus base@L1 (default — not counted), 4 rituals/milestones (universal),
-- 2-5 modes per type. ~18-20 total events per personality across 50 levels.

-- ─── Tag broadening (share existing packs across more personalities) ────
UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','mysterious','intellectual']           WHERE id = 'pack_weather';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','provocative']                          WHERE id = 'pack_date';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['intellectual','supportive']                         WHERE id = 'pack_food';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['provocative','mysterious']                          WHERE id = 'pack_vibe';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','mysterious','intellectual','provocative'] WHERE id = 'pack_real';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','intellectual','mysterious']            WHERE id = 'pack_daily_life';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','mysterious','intellectual','provocative'] WHERE id = 'pack_cinematic';

-- ─── Level redistribution (avoid conflicts created by the new tags) ────
UPDATE public.rewards_catalog SET level = 7  WHERE id = 'pack_weather';     -- 10 → 7
UPDATE public.rewards_catalog SET level = 7  WHERE id = 'pack_style';       -- 10 → 7
UPDATE public.rewards_catalog SET level = 11 WHERE id = 'pack_date';        -- 18 → 11
UPDATE public.rewards_catalog SET level = 11 WHERE id = 'pack_studio';      -- 10 → 11
UPDATE public.rewards_catalog SET level = 11 WHERE id = 'pack_midnight';    -- 18 → 11
UPDATE public.rewards_catalog SET level = 32 WHERE id = 'pack_active';      -- 33 → 32
UPDATE public.rewards_catalog SET level = 41 WHERE id = 'pack_after_dark';  -- 37 → 41
UPDATE public.rewards_catalog SET level = 46 WHERE id = 'pack_party';       -- 45 → 46
