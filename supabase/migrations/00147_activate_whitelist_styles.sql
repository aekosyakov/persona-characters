-- 00147_activate_whitelist_styles.sql
--
-- Follow-up to 00145_deactivate_dead_styles.sql. The whitelist in 00145
-- defines the 18 slugs that MUST remain active, but it does so via
-- `WHERE slug NOT IN (whitelist)` — which only flips out-of-whitelist
-- rows to is_active=false and never touches the whitelisted ones.
--
-- On remote DB pre-existing data drift had already set 5 of those
-- whitelist slugs to is_active=false (verified during sub-spec C
-- deploy on 2026-05-02): natural, intellectual, mysterious,
-- provocative, supportive. Runtime was unaffected because:
--   - chat_core.ts:567-595 / :650-654 personality_type loaders match
--     by slug only, no .eq("is_active", true) filter
--   - the picker's "Natural" chip is synthesized client-side as the
--     no-tone / no-roleplay state, not loaded from this row
--
-- This migration flips them to active so the data matches the design
-- intent in spec § 2.3 and 00145's header. Defensive against a future
-- refactor that adds an is_active filter to those loaders.
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 3.4

UPDATE public.communication_styles
SET is_active = true
WHERE slug IN (
  'natural',                                           -- picker default + base voice fallback
  'intellectual', 'mysterious', 'provocative', 'supportive'  -- personality_type rows
);
