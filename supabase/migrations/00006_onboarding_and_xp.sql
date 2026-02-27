-- 00006_onboarding_and_xp.sql
-- Adds missing columns for onboarding flow and XP increment function

-- =============================================================================
-- 1. Add onboarding-related columns to profiles
-- =============================================================================

-- User's selected intent from onboarding (companionship, romance, self_growth, fun)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS primary_intent text;

-- Character IDs liked during onboarding (and later from browse)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS liked_character_ids text[] DEFAULT '{}';

-- Whether the user has completed the onboarding flow
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS onboarding_completed boolean DEFAULT false;

-- =============================================================================
-- 2. Create increment_relationship_xp function
--    Called by chat-stream Edge Function after each message exchange.
--    Upserts into relationship_levels, incrementing XP and recalculating level.
--    Level formula: level = floor(sqrt(xp / 10)) + 1, capped at 100.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.increment_relationship_xp(
  p_user_id      uuid,
  p_character_id text,
  p_xp           int DEFAULT 1
)
RETURNS void AS $$
DECLARE
  v_new_xp  int;
  v_new_level int;
BEGIN
  INSERT INTO public.relationship_levels (user_id, character_id, xp, level, last_interaction_at)
  VALUES (p_user_id, p_character_id, p_xp, 1, now())
  ON CONFLICT (user_id, character_id)
  DO UPDATE SET
    xp = relationship_levels.xp + p_xp,
    last_interaction_at = now();

  -- Recalculate level based on accumulated XP
  SELECT xp INTO v_new_xp
  FROM public.relationship_levels
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- Level formula: sqrt(xp/10) + 1, minimum 1, maximum 100
  v_new_level := LEAST(100, GREATEST(1, FLOOR(SQRT(v_new_xp::numeric / 10)) + 1));

  UPDATE public.relationship_levels
  SET level = v_new_level
  WHERE user_id = p_user_id AND character_id = p_character_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
