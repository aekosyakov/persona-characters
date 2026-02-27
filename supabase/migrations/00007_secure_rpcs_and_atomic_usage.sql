-- 00007_secure_rpcs_and_atomic_usage.sql
-- Security hardening: lock down SECURITY DEFINER RPCs, add atomic usage claim

-- =============================================================================
-- 1. Revoke direct client access to SECURITY DEFINER RPCs
--    These should only be called from Edge Functions (service_role).
--    Prevents privilege escalation where any authenticated user could
--    call increment_daily_usage / increment_relationship_xp with another
--    user's ID.
-- =============================================================================

REVOKE EXECUTE ON FUNCTION public.increment_daily_usage(uuid, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_daily_usage(uuid, int, int) TO service_role;

REVOKE EXECUTE ON FUNCTION public.increment_relationship_xp(uuid, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_relationship_xp(uuid, text, int) TO service_role;

-- =============================================================================
-- 2. Atomic daily message claim (prevents race condition)
--    Atomically checks the daily limit and increments messages_sent in one
--    locked transaction. Returns TRUE if the message slot was claimed,
--    FALSE if the limit has been reached.
--    Tokens are updated separately after streaming completes.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.claim_daily_message(
  p_user_id  uuid,
  p_limit    int
)
RETURNS boolean AS $$
DECLARE
  v_current int;
BEGIN
  -- Ensure the row exists
  INSERT INTO public.daily_usage (user_id, date, messages_sent, tokens_used)
  VALUES (p_user_id, CURRENT_DATE, 0, 0)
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

-- Only service_role can call this function
REVOKE EXECUTE ON FUNCTION public.claim_daily_message(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_daily_message(uuid, int) TO service_role;

-- =============================================================================
-- 3. Replace redundant is_premium boolean with generated column
--    subscription_tier is the source of truth (3-tier: free/plus/unlimited).
--    is_premium is kept as a derived column for backward compatibility.
-- =============================================================================

ALTER TABLE public.profiles DROP COLUMN IF EXISTS is_premium;
ALTER TABLE public.profiles
  ADD COLUMN is_premium boolean GENERATED ALWAYS AS (subscription_tier != 'free') STORED;
