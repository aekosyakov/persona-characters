-- Rebalance photo_pack rewards so every personality_type gets exactly 6
-- non-base packs (+ universal pack_base = 7). Discussed 2026-05-09.
--
-- Before this migration:
--   supportive=7, mysterious=4, intellectual=4, provocative=5
-- After:
--   supportive=6, mysterious=6, intellectual=6, provocative=6
--
-- Change set:
--   pack_real         supportive             → supportive, mysterious
--   pack_food         supportive             → intellectual
--   pack_daily_life   supportive             → supportive, intellectual
--   pack_after_dark   provocative            → provocative, mysterious
--   pack_active       supportive, intellectual → supportive, intellectual, provocative
--
-- Additive in spirit (only pack_food drops `supportive`); the rest broaden
-- audience. Live impact: 4 personalities each gain 1-2 new pack rewards
-- on level-up; nobody loses an existing reward they already unlocked
-- (rewards_catalog is the SOURCE catalog; per-user `event_rewards`
-- assignment isn't touched here, so already-fired pack_food rewards
-- to supportive characters stay fired).

UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','mysterious']                  WHERE id = 'pack_real';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['intellectual']                              WHERE id = 'pack_food';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','intellectual']                WHERE id = 'pack_daily_life';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['provocative','mysterious']                 WHERE id = 'pack_after_dark';
UPDATE public.rewards_catalog SET personality_tags = ARRAY['supportive','intellectual','provocative']  WHERE id = 'pack_active';
