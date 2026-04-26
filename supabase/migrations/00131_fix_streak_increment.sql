-- Fix streak never incrementing past 0.
--
-- Original update_streak (00087) used relationship_levels.last_interaction_at
-- as the "did we already count today" signal. But add_xp_relationship_level
-- (00052) writes last_interaction_at = now() on every XP award, so by the
-- time chat-stream calls update_streak, last_interaction_at == today
-- regardless of whether the streak was already counted today. The function
-- short-circuits on `v_last_date = v_today` and returns the old value
-- (0 for new conversations) — streak is stuck at 0 forever.
--
-- Fix: track a dedicated `last_streak_date` column that ONLY update_streak
-- writes. Decouples streak bookkeeping from the chatty last_interaction_at
-- timestamp.

ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS last_streak_date date;

-- Backfill for users with an existing non-zero streak: anchor last_streak_date
-- to the local date of last_interaction_at. Today's chat won't double-count;
-- tomorrow's chat will increment as expected.
UPDATE public.relationship_levels rl
   SET last_streak_date = (rl.last_interaction_at AT TIME ZONE COALESCE(p.timezone, 'UTC'))::date
  FROM public.profiles p
 WHERE p.id = rl.user_id
   AND rl.streak_days > 0
   AND rl.last_interaction_at IS NOT NULL
   AND rl.last_streak_date IS NULL;

CREATE OR REPLACE FUNCTION public.update_streak(
  p_user_id uuid,
  p_character_id text
)
RETURNS TABLE(streak_days int, best_streak_days int)
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_tz text;
  v_last_streak_date date;
  v_current_streak int;
  v_best_streak int;
  v_today date;
BEGIN
  SELECT COALESCE(p.timezone, 'UTC')
  INTO v_tz
  FROM profiles p
  WHERE p.id = p_user_id;

  v_today := (now() AT TIME ZONE v_tz)::date;

  SELECT rl.last_streak_date, rl.streak_days, COALESCE(rl.best_streak_days, 0)
  INTO v_last_streak_date, v_current_streak, v_best_streak
  FROM relationship_levels rl
  WHERE rl.user_id = p_user_id AND rl.character_id = p_character_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  IF v_last_streak_date IS NULL THEN
    -- Never streaked before (new user OR pre-fix row that we couldn't
    -- backfill because streak_days was 0).
    v_current_streak := 1;
  ELSIF v_last_streak_date = v_today THEN
    -- Already counted today's chat — no change.
    RETURN QUERY SELECT v_current_streak, v_best_streak;
    RETURN;
  ELSIF v_last_streak_date = v_today - 1 THEN
    v_current_streak := v_current_streak + 1;
  ELSE
    v_current_streak := 1;
  END IF;

  IF v_current_streak > v_best_streak THEN
    v_best_streak := v_current_streak;
  END IF;

  UPDATE relationship_levels
     SET streak_days = v_current_streak,
         best_streak_days = v_best_streak,
         last_streak_date = v_today
   WHERE user_id = p_user_id AND character_id = p_character_id;

  RETURN QUERY SELECT v_current_streak, v_best_streak;
END;
$$;
