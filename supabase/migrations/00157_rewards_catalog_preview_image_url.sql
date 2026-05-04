-- rewards_catalog.preview_image_url — V1 hero imagery substrate.
--
-- Single nullable text column. Filled by the
-- characters/scripts/generate_reward_previews.py pipeline. Drip and
-- milestone rows stay null intentionally — they render text-with-icon.
-- Future per-character override lives in
-- character_rewards_flavor.flavor.preview_image_url; this column is
-- the generic fallback. See
-- docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md.

ALTER TABLE public.rewards_catalog
  ADD COLUMN IF NOT EXISTS preview_image_url text NULL;
