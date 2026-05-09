-- Reward progression redesign 2026-05-09.
--
-- Goals:
--  * 3 packs visible in the first 10 levels for every personality_type
--    (pack_base @ L1, thematic @ L4, second @ L10).
--  * No two rewards on the same level for the same personality_type
--    (single source-of-truth `level`; personality_tags decides who sees the row).
--  * Modes spread across mid+late game so the curve doesn't dead-zone after L37.
--
-- Changes 18 reward rows' `level`. personality_tags untouched (set in earlier
-- migration `rebalance_pack_personality_tags`).
--
-- Per-personality schedule pinned in scripts/_progression_bundles/*.json after
-- this migration runs.

-- ─── Packs: front-load + spread ──────────────────────────────────────────
UPDATE public.rewards_catalog SET level = 4  WHERE id = 'pack_cozy';        -- 11 → 4
UPDATE public.rewards_catalog SET level = 10 WHERE id = 'pack_style';       -- 11 → 10
UPDATE public.rewards_catalog SET level = 10 WHERE id = 'pack_studio';      -- 18 → 10
UPDATE public.rewards_catalog SET level = 10 WHERE id = 'pack_weather';     -- 18 → 10
UPDATE public.rewards_catalog SET level = 18 WHERE id = 'pack_date';        -- 23 → 18
UPDATE public.rewards_catalog SET level = 18 WHERE id = 'pack_food';        -- 45 → 18
UPDATE public.rewards_catalog SET level = 18 WHERE id = 'pack_midnight';    -- 30 → 18
UPDATE public.rewards_catalog SET level = 28 WHERE id = 'pack_real';        -- 35 → 28
UPDATE public.rewards_catalog SET level = 33 WHERE id = 'pack_active';      -- 30 → 33
UPDATE public.rewards_catalog SET level = 37 WHERE id = 'pack_after_dark';  -- 35 → 37
UPDATE public.rewards_catalog SET level = 37 WHERE id = 'pack_daily_life';  -- 40 → 37

-- ─── Modes: cluster L13 (one per type), then steady ─────────────────────
UPDATE public.rewards_catalog SET level = 13 WHERE id = 'mode_nerd';        -- 11 → 13
UPDATE public.rewards_catalog SET level = 13 WHERE id = 'mode_therapist';   -- 4  → 13
UPDATE public.rewards_catalog SET level = 17 WHERE id = 'mode_poetic';      -- 13 → 17
UPDATE public.rewards_catalog SET level = 24 WHERE id = 'mode_vampire';     -- 23 → 24
UPDATE public.rewards_catalog SET level = 34 WHERE id = 'mode_rockstar';    -- 30 → 34
UPDATE public.rewards_catalog SET level = 42 WHERE id = 'mode_mentor';      -- 23 → 42
UPDATE public.rewards_catalog SET level = 48 WHERE id = 'mode_astrology';   -- 42 → 48

-- ─── Milestones: fill missing accent + preview ──────────────────────────
-- Existing pattern: /character-images/_shared/reward_previews/{id}.jpg?v=...
-- Bumped version stamp so caches invalidate when the image asset is uploaded.
UPDATE public.rewards_catalog
SET
  accent_color      = '#FB923C',
  preview_image_url = 'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/milestone_lv25.jpg?v=20260509'
WHERE id = 'milestone_lv25';

UPDATE public.rewards_catalog
SET
  accent_color      = '#FCD34D',
  preview_image_url = 'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/milestone_lv50.jpg?v=20260509'
WHERE id = 'milestone_lv50';
