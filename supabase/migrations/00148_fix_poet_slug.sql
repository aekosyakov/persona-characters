-- 00148_fix_poet_slug.sql
--
-- Hotfix to 00145_deactivate_dead_styles.sql whitelist. The whitelist
-- listed 'poetic' as one of the 10 active roleplay slugs, but the
-- actual DB slug is 'poet' (with name="Poetic" — the "Poetic" picker
-- label is just the row's display name). Catalog payload
-- mode_id: "poetic" is decorative metadata that matches the catalog
-- id mode_poetic, NOT a join key — verified by user during brainstorm
-- ("поэт работает нормально на клиенте, значит отсылаем правильно").
--
-- The 'poetic' slug does not exist in communication_styles. As a
-- result, 00145's NOT IN clause silently deactivated the actual
-- 'poet' row, hiding the Poetic chip from the picker for users on
-- clients that filter by is_active.
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 3.4

UPDATE public.communication_styles
SET is_active = true
WHERE slug = 'poet';
