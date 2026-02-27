-- 00009_gallery_and_progression_v2.sql
-- Gallery unlocks table, active look on relationship_levels, and signal XP RPC

-- =============================================================================
-- 1. gallery_unlocks: tracks which images each user has unlocked
-- =============================================================================

CREATE TABLE public.gallery_unlocks (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  character_id text NOT NULL,
  relationship_type text NOT NULL,
  image_id text NOT NULL,
  unlocked_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE(user_id, character_id, image_id)
);

ALTER TABLE public.gallery_unlocks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own gallery unlocks"
  ON public.gallery_unlocks FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own gallery unlocks"
  ON public.gallery_unlocks FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- =============================================================================
-- 2. active_look_image_id on relationship_levels (premium avatar override)
-- =============================================================================

ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS active_look_image_id text;

-- =============================================================================
-- 3. award_signal_xp RPC — called by extract-memories after interaction
--    classification. Signal bonuses have NO daily cap.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.award_signal_xp(
  p_user_id uuid,
  p_character_id text,
  p_relationship_type text DEFAULT 'friend',
  p_depth_bonus integer DEFAULT 0,
  p_curiosity_bonus integer DEFAULT 0
) RETURNS void AS $$
DECLARE
  v_new_xp    int;
  v_new_level int;
BEGIN
  -- Add signal bonuses to the active relationship path
  UPDATE public.relationship_levels
  SET xp = xp + p_depth_bonus + p_curiosity_bonus
  WHERE user_id = p_user_id
    AND character_id = p_character_id
    AND relationship_type = p_relationship_type
    AND is_active = true;

  -- Recalculate level (same formula as increment_relationship_xp)
  SELECT xp INTO v_new_xp
  FROM public.relationship_levels
  WHERE user_id = p_user_id
    AND character_id = p_character_id
    AND relationship_type = p_relationship_type;

  IF v_new_xp IS NOT NULL THEN
    v_new_level := LEAST(100, GREATEST(1, FLOOR(SQRT(v_new_xp::numeric / 10)) + 1));

    UPDATE public.relationship_levels
    SET level = v_new_level
    WHERE user_id = p_user_id
      AND character_id = p_character_id
      AND relationship_type = p_relationship_type;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Only service_role can call this (called from extract-memories Edge Function)
REVOKE EXECUTE ON FUNCTION public.award_signal_xp(uuid, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.award_signal_xp(uuid, text, text, integer, integer) TO service_role;
