-- 00008_per_path_relationships.sql
-- Per-path relationship rows: each (user, character, type) is an independent row.
-- Adds gallery_manifest to characters table.

-- =============================================================================
-- 1. Add is_active column to relationship_levels
-- =============================================================================

ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;

-- =============================================================================
-- 2. Replace UNIQUE constraint: (user_id, character_id) → (user_id, character_id, relationship_type)
-- =============================================================================

ALTER TABLE public.relationship_levels
  DROP CONSTRAINT IF EXISTS relationship_levels_user_id_character_id_key;

ALTER TABLE public.relationship_levels
  ADD CONSTRAINT relationship_levels_user_character_type_key
  UNIQUE (user_id, character_id, relationship_type);

-- Partial index: at most one active path per user+character
CREATE UNIQUE INDEX IF NOT EXISTS idx_relationship_levels_active
  ON public.relationship_levels (user_id, character_id)
  WHERE is_active = true;

-- =============================================================================
-- 3. Add gallery_manifest jsonb column to characters table
-- =============================================================================

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS gallery_manifest jsonb;

-- =============================================================================
-- 4. Drop old 3-param overload, replace with path-aware version
-- =============================================================================

DROP FUNCTION IF EXISTS public.increment_relationship_xp(uuid, text, int);

CREATE OR REPLACE FUNCTION public.increment_relationship_xp(
  p_user_id        uuid,
  p_character_id   text,
  p_xp             int  DEFAULT 1,
  p_relationship_type text DEFAULT 'friend'
)
RETURNS void AS $$
DECLARE
  v_new_xp    int;
  v_new_level int;
BEGIN
  INSERT INTO public.relationship_levels
    (user_id, character_id, relationship_type, xp, level, is_active, last_interaction_at)
  VALUES
    (p_user_id, p_character_id, p_relationship_type, p_xp, 1, true, now())
  ON CONFLICT (user_id, character_id, relationship_type)
  DO UPDATE SET
    xp = relationship_levels.xp + p_xp,
    last_interaction_at = now();

  -- Recalculate level
  SELECT xp INTO v_new_xp
  FROM public.relationship_levels
  WHERE user_id = p_user_id
    AND character_id = p_character_id
    AND relationship_type = p_relationship_type;

  v_new_level := LEAST(100, GREATEST(1, FLOOR(SQRT(v_new_xp::numeric / 10)) + 1));

  UPDATE public.relationship_levels
  SET level = v_new_level
  WHERE user_id = p_user_id
    AND character_id = p_character_id
    AND relationship_type = p_relationship_type;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =============================================================================
-- 5. New RPC: switch_relationship_type
--    Deactivates current active path, activates (or creates) the target path.
--    Returns the new path's level and xp.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.switch_relationship_type(
  p_user_id        uuid,
  p_character_id   text,
  p_new_type       text
)
RETURNS TABLE(out_level int, out_xp int, out_relationship_type text, out_is_active boolean) AS $$
BEGIN
  -- Deactivate current active path
  UPDATE public.relationship_levels rl
  SET is_active = false
  WHERE rl.user_id = p_user_id
    AND rl.character_id = p_character_id
    AND rl.is_active = true;

  -- Activate or create the target path
  INSERT INTO public.relationship_levels
    (user_id, character_id, relationship_type, xp, level, is_active, last_interaction_at)
  VALUES
    (p_user_id, p_character_id, p_new_type, 0, 1, true, now())
  ON CONFLICT (user_id, character_id, relationship_type)
  DO UPDATE SET
    is_active = true;

  -- Return the activated row
  RETURN QUERY
  SELECT rl.level, rl.xp, rl.relationship_type, rl.is_active
  FROM public.relationship_levels rl
  WHERE rl.user_id = p_user_id
    AND rl.character_id = p_character_id
    AND rl.relationship_type = p_new_type;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =============================================================================
-- 6. Backfill: ensure all existing rows are active
-- =============================================================================

UPDATE public.relationship_levels
SET is_active = true
WHERE is_active IS NULL;
