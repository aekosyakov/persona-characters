-- 00052_mode_based_relationships.sql
-- Architectural shift: relationship_type → mode
--
-- Design doc: "mode": "friend | flirt"
-- "Same content, different attention vector. Relationship level never resets. Shared memory."
--
-- Before: multiple rows per user×character (one per relationship_type), with is_active flag
-- After:  ONE row per user×character, with mode column ('friend' or 'flirt')

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. relationship_levels: add mode, merge rows, drop relationship_type
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'friend';

-- Set mode based on currently active relationship_type
UPDATE public.relationship_levels
SET mode = 'flirt'
WHERE relationship_type = 'romantic' AND is_active = true;

-- Merge duplicate rows: keep the one with the highest level (best progress)
-- For users with both friend and romantic rows, keep the better one
DELETE FROM public.relationship_levels
WHERE id NOT IN (
  SELECT DISTINCT ON (user_id, character_id) id
  FROM public.relationship_levels
  ORDER BY user_id, character_id, level DESC, xp DESC
);

-- All remaining rows are now the single row per user×character
UPDATE public.relationship_levels SET is_active = true;

-- Drop old constraints/indexes
DROP INDEX IF EXISTS idx_relationship_levels_active;
ALTER TABLE public.relationship_levels
  DROP CONSTRAINT IF EXISTS relationship_levels_user_id_character_id_relationship_type_key;

-- Add new unique constraint
ALTER TABLE public.relationship_levels
  ADD CONSTRAINT relationship_levels_user_character_unique
  UNIQUE (user_id, character_id);

-- Drop obsolete columns
ALTER TABLE public.relationship_levels
  DROP COLUMN IF EXISTS relationship_type,
  DROP COLUMN IF EXISTS is_active;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. gallery_unlocks: drop relationship_type
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.gallery_unlocks
  DROP COLUMN IF EXISTS relationship_type;

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. pending_photo_deliveries: drop relationship_type
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.pending_photo_deliveries
  DROP COLUMN IF EXISTS relationship_type;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. gallery_photo_levels: drop relationship_type (flirt_only flag is enough)
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public.gallery_photo_levels
  DROP COLUMN IF EXISTS relationship_type;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. conversations: replace relationship_type with mode
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations'
      AND column_name = 'relationship_type'
  ) THEN
    ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'friend';
    EXECUTE 'UPDATE public.conversations SET mode = CASE WHEN relationship_type = ''romantic'' THEN ''flirt'' ELSE ''friend'' END';
    ALTER TABLE public.conversations DROP COLUMN relationship_type;
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. characters: simplify available_relationship_types
-- ═══════════════════════════════════════════════════════════════════════════

-- No longer used for path-switching, but keep column for backward compat
UPDATE public.characters
SET available_relationship_types = ARRAY['friend'];

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. RPC: increment_relationship_xp (keep old signature for backward compat)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.increment_relationship_xp(
  p_user_id uuid,
  p_character_id text,
  p_xp int DEFAULT 1,
  p_relationship_type text DEFAULT 'friend'  -- IGNORED, kept for backward compat
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.relationship_levels (user_id, character_id, xp, level)
  VALUES (
    p_user_id, p_character_id, p_xp,
    LEAST(100, GREATEST(1, FLOOR(SQRT(p_xp::numeric / 10)) + 1))
  )
  ON CONFLICT (user_id, character_id) DO UPDATE
  SET
    xp = relationship_levels.xp + p_xp,
    level = LEAST(100, GREATEST(1, FLOOR(SQRT((relationship_levels.xp + p_xp)::numeric / 10)) + 1)),
    last_interaction_at = now();
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. RPC: award_signal_xp (keep old signature for backward compat)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.award_signal_xp(
  p_user_id uuid,
  p_character_id text,
  p_relationship_type text DEFAULT 'friend',  -- IGNORED
  p_depth_bonus int DEFAULT 0,
  p_curiosity_bonus int DEFAULT 0
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_total int;
BEGIN
  v_total := p_depth_bonus + p_curiosity_bonus;
  IF v_total <= 0 THEN RETURN; END IF;

  UPDATE public.relationship_levels
  SET
    xp = xp + v_total,
    level = LEAST(100, GREATEST(1, FLOOR(SQRT((xp + v_total)::numeric / 10)) + 1)),
    last_interaction_at = now()
  WHERE user_id = p_user_id AND character_id = p_character_id;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 9. RPC: switch_relationship_type → now just sets mode (no reset!)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.switch_relationship_type(
  p_user_id uuid,
  p_character_id text,
  p_new_type text  -- 'friend', 'flirt', or legacy 'romantic' → mapped to 'flirt'
)
RETURNS TABLE(out_level int, out_xp int, out_relationship_type text, out_is_active boolean)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_mode text;
BEGIN
  v_mode := CASE p_new_type
    WHEN 'romantic' THEN 'flirt'
    WHEN 'flirt' THEN 'flirt'
    ELSE 'friend'
  END;

  -- Just update mode — NO reset, NO data deletion
  -- "Relationship level never resets. Shared memory."
  INSERT INTO public.relationship_levels (user_id, character_id, mode)
  VALUES (p_user_id, p_character_id, v_mode)
  ON CONFLICT (user_id, character_id) DO UPDATE SET mode = v_mode;

  RETURN QUERY
  SELECT rl.level, rl.xp, v_mode, true
  FROM public.relationship_levels rl
  WHERE rl.user_id = p_user_id AND rl.character_id = p_character_id;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 10. RPC: reset_and_switch_relationship → now just sets mode (NO RESET!)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.reset_and_switch_relationship(
  p_user_id uuid,
  p_character_id text,
  p_new_type text
)
RETURNS TABLE(out_level int, out_xp int, out_relationship_type text)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_mode text;
BEGIN
  v_mode := CASE p_new_type
    WHEN 'romantic' THEN 'flirt'
    WHEN 'flirt' THEN 'flirt'
    ELSE 'friend'
  END;

  -- Design doc: "Relationship level never resets. Shared memory."
  -- This function now just sets mode, identical to switch_relationship_type.
  INSERT INTO public.relationship_levels (user_id, character_id, mode)
  VALUES (p_user_id, p_character_id, v_mode)
  ON CONFLICT (user_id, character_id) DO UPDATE SET mode = v_mode;

  RETURN QUERY
  SELECT rl.level, rl.xp, v_mode
  FROM public.relationship_levels rl
  WHERE rl.user_id = p_user_id AND rl.character_id = p_character_id;
END;
$$;

COMMIT;
