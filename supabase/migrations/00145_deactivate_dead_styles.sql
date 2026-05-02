-- 00145_deactivate_dead_styles.sql
--
-- Soft-deactivate every row in communication_styles that the shipping
-- client picker no longer renders. Whitelist = 18 slugs total: 14
-- active picker slugs (4 tones + 10 roleplays per docs/superpowers/
-- specs/2026-05-02-mode-tier-gating-design.md § 2.2) plus 4
-- personality_type rows that chat_core.ts:567-595 and :650-654 load
-- by slug for personality reasoning patterns
-- (intellectual, mysterious, provocative, supportive — see § 2.3
-- caveat). Those loaders match by slug only and do NOT filter by
-- is_active today, so technically the rows could be deactivated and
-- still work — but keeping them in the whitelist prevents a future
-- refactor that adds an is_active filter from silently breaking
-- personality reasoning across the catalog.
--
-- Soft (not hard) delete because:
--   1. examples JSON in those rows is expensive content (~50 entries
--      × language × gender) — cheap to keep, expensive to regenerate.
--   2. user_character_styles.tone_id / .roleplay_id are ON DELETE
--      SET NULL, but a soft deactivation degrades any straggling user
--      to no-style (matches the WHERE is_active = true filter at
--      chat_core.ts:612) without data loss.
--   3. Reversing requires one row update per slug.
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 3.4

UPDATE public.communication_styles
SET is_active = false
WHERE slug NOT IN (
  -- Tone (4)
  'natural', 'sarcastic', 'flirty', 'chill',
  -- Roleplay (10)
  'samurai', 'vampire', 'noir', 'royalty', 'astrology',
  'gen_z', 'anime', 'poetic', 'rockstar', 'nerd',
  -- Personality_type rows (must remain active — chat_core.ts:567+ loads by slug)
  'intellectual', 'mysterious', 'provocative', 'supportive'
);
