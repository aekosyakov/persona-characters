-- 00146_add_anime_genz_to_catalog.sql
--
-- Adds the two roleplay modes that ship in the client picker but are
-- missing from rewards_catalog (so the picker has no unlock metadata
-- to render lock icons / level hints for them).
--
-- Levels per design: gen_z at Lv 8 (between poetic-6 and nerd-11),
-- anime at Lv 14 (between nerd-11 and vampire-18).
-- Both free-tier, idempotent via ON CONFLICT.
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 3.2

INSERT INTO public.rewards_catalog
  (id, level, tier_required, category, type, payload, flavor_key, display_order)
VALUES
  ('mode_gen_z', 8,  'free', 'voice', 'mode_unlock', '{"mode_id": "gen_z"}'::jsonb, 'mode_gen_z', 0),
  ('mode_anime', 14, 'free', 'voice', 'mode_unlock', '{"mode_id": "anime"}'::jsonb, 'mode_anime', 0)
ON CONFLICT (id) DO NOTHING;
