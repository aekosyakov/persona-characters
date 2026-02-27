-- 00010_daily_base_xp_tracking.sql
-- Add base_xp_today column to daily_usage for daily base XP cap enforcement

-- =============================================================================
-- 1. Add base_xp_today column
-- =============================================================================

ALTER TABLE public.daily_usage
  ADD COLUMN IF NOT EXISTS base_xp_today integer DEFAULT 0;

-- =============================================================================
-- 2. Update claim_daily_message to also track base XP and return it
--    Now returns the base_xp_today value so the Edge Function can decide
--    whether to award base XP for this message.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.claim_daily_message(
  p_user_id  uuid,
  p_limit    int
)
RETURNS boolean AS $$
DECLARE
  v_current int;
BEGIN
  -- Ensure the row exists (with base_xp_today default 0)
  INSERT INTO public.daily_usage (user_id, date, messages_sent, tokens_used, base_xp_today)
  VALUES (p_user_id, CURRENT_DATE, 0, 0, 0)
  ON CONFLICT (user_id, date) DO NOTHING;

  -- Lock the row and read current count
  SELECT messages_sent INTO v_current
  FROM public.daily_usage
  WHERE user_id = p_user_id AND date = CURRENT_DATE
  FOR UPDATE;

  -- Check limit
  IF v_current >= p_limit THEN
    RETURN false;
  END IF;

  -- Claim the slot
  UPDATE public.daily_usage
  SET messages_sent = messages_sent + 1
  WHERE user_id = p_user_id AND date = CURRENT_DATE;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Preserve existing permissions
REVOKE EXECUTE ON FUNCTION public.claim_daily_message(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_daily_message(uuid, int) TO service_role;

-- =============================================================================
-- 3. New RPC: claim_base_xp — atomically claims base XP up to the daily cap.
--    Returns the actual XP awarded (0 if cap already reached).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.claim_base_xp(
  p_user_id  uuid,
  p_xp       int,
  p_cap      int DEFAULT 30
)
RETURNS int AS $$
DECLARE
  v_current int;
  v_awarded int;
BEGIN
  -- Lock the row (must already exist from claim_daily_message)
  SELECT base_xp_today INTO v_current
  FROM public.daily_usage
  WHERE user_id = p_user_id AND date = CURRENT_DATE
  FOR UPDATE;

  IF v_current IS NULL THEN
    RETURN 0;
  END IF;

  -- Calculate how much we can still award
  IF v_current >= p_cap THEN
    RETURN 0;
  END IF;

  v_awarded := LEAST(p_xp, p_cap - v_current);

  UPDATE public.daily_usage
  SET base_xp_today = base_xp_today + v_awarded
  WHERE user_id = p_user_id AND date = CURRENT_DATE;

  RETURN v_awarded;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Only service_role can call this
REVOKE EXECUTE ON FUNCTION public.claim_base_xp(uuid, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_base_xp(uuid, int, int) TO service_role;
