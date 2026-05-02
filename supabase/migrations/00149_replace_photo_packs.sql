-- 00149_replace_photo_packs.sql
--
-- Sub-spec D: replace 6 thematic photo_pack rows with 12 progression-based
-- Scene Packs (Base/Night/Weather/Style/Cozy/Date/Vibe/Real/Active/Daily Life/
-- Party/Cinematic). No live users yet (per spec § 3.3) so no data migration
-- needed for user-facing state.
--
-- Mode unlocks, milestones, feature_photos_unlock are unchanged.
--
-- Spec: docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md § 3.10

-- 1. Drop old photo_pack rows.
DELETE FROM public.rewards_catalog
WHERE id IN (
  'pack_window_view', 'pack_outdoor', 'pack_cafe',
  'pack_night_out', 'pack_cozy_home', 'pack_travel'
);

-- 2. Drop their per-character flavor (will be regenerated for new packs).
DELETE FROM public.character_rewards_flavor
WHERE flavor_key IN (
  'pack_window_view', 'pack_outdoor', 'pack_cafe',
  'pack_night_out', 'pack_cozy_home', 'pack_travel'
);

-- 3. Insert 12 new Scene Packs (idempotent via ON CONFLICT).
INSERT INTO public.rewards_catalog
  (id, level, tier_required, category, type, payload, flavor_key, display_order)
VALUES
  ('pack_base',       1,  'free', 'photo', 'photo_pack', '{"pack_id": "base"}'::jsonb,       'pack_base',       0),
  ('pack_night',      5,  'free', 'photo', 'photo_pack', '{"pack_id": "night"}'::jsonb,      'pack_night',      0),
  ('pack_weather',    10, 'free', 'photo', 'photo_pack', '{"pack_id": "weather"}'::jsonb,    'pack_weather',    0),
  ('pack_style',      13, 'free', 'photo', 'photo_pack', '{"pack_id": "style"}'::jsonb,      'pack_style',      0),
  ('pack_cozy',       16, 'free', 'photo', 'photo_pack', '{"pack_id": "cozy"}'::jsonb,       'pack_cozy',       0),
  ('pack_date',       19, 'free', 'photo', 'photo_pack', '{"pack_id": "date"}'::jsonb,       'pack_date',       0),
  ('pack_vibe',       22, 'free', 'photo', 'photo_pack', '{"pack_id": "vibe"}'::jsonb,       'pack_vibe',       0),
  ('pack_real',       25, 'free', 'photo', 'photo_pack', '{"pack_id": "real"}'::jsonb,       'pack_real',       0),
  ('pack_active',     28, 'free', 'photo', 'photo_pack', '{"pack_id": "active"}'::jsonb,     'pack_active',     0),
  ('pack_daily_life', 32, 'free', 'photo', 'photo_pack', '{"pack_id": "daily_life"}'::jsonb, 'pack_daily_life', 0),
  ('pack_party',      36, 'free', 'photo', 'photo_pack', '{"pack_id": "party"}'::jsonb,      'pack_party',      0),
  ('pack_cinematic',  40, 'free', 'photo', 'photo_pack', '{"pack_id": "cinematic"}'::jsonb,  'pack_cinematic',  0)
ON CONFLICT (id) DO NOTHING;
