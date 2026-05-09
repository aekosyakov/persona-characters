-- 00161_deactivate_picker_stray_styles.sql
--
-- The communication-style picker (Flutter `communication_style_sheet.dart`
-- → `communication_style_repository.dart::getCatalog`) loads with
-- `.eq('is_active', true)` and partitions the result by `axis`. Five
-- rows on `axis = 'roleplay'` slip through that filter today and clutter
-- the Voice / Aesthetic-lens grid:
--
--   * `natural`         — duplicate of the client-synthesized "Natural"
--                         pill rendered when nothing is selected on
--                         either axis (see communication_style_sheet.dart
--                         `naturalSelected` / `_onNaturalTap`).
--   * `supportive`,
--     `provocative`,
--     `intellectual`,
--     `mysterious`      — personality_type reasoning rows. chat_core.ts
--                         `personalityPromptText` block (around L575-L605)
--                         loads them by slug for the pass-1 reasoning
--                         examples. They were defensively re-activated in
--                         00147 ("future refactor that adds an is_active
--                         filter") but they semantically aren't aesthetic
--                         lenses and shouldn't sit in the picker.
--
-- Deactivating them is safe TODAY because:
--   1. chat_core.ts:580 personality loader matches by slug only and does
--      NOT filter by `is_active` — examples will keep loading regardless.
--   2. chat_core.ts:619 user-selection loader DOES filter by is_active,
--      so anyone who picked one of these rows as their lens will silently
--      drop to no-lens. There is exactly one such user-character pair
--      today (a single dev account on `provocative`); acceptable loss.
--
-- If chat_core's personality loader ever grows an `is_active` filter,
-- this migration is the regression to look at — flip the four
-- personality slugs back to `is_active = true` and remove them from
-- the picker via a different mechanism (axis split or picker_visible
-- column).
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 2.2
-- (canonical picker-visible whitelist is 4 tones + 10 roleplays; none of
-- the five rows here are in either list).

UPDATE public.communication_styles
SET is_active = false
WHERE axis = 'roleplay'
  AND slug IN (
    'natural',
    'supportive',
    'provocative',
    'intellectual',
    'mysterious'
  );
