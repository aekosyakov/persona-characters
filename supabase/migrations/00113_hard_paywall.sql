-- 00113_hard_paywall.sql
-- Hard paywall: free tier = 15 messages TOTAL + 1 photo TOTAL (demo mode).

-- 1. Lifetime counters for demo mode
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS total_messages_sent INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS demo_photo_sent BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Free tier message limit check (lifetime, not daily)
CREATE OR REPLACE FUNCTION check_free_message_limit(p_user_id UUID, p_limit INT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_total INT;
  v_tier TEXT;
BEGIN
  SELECT subscription_tier, total_messages_sent
  INTO v_tier, v_total
  FROM profiles WHERE id = p_user_id;

  -- Paid tiers bypass this check (they use daily limits)
  IF v_tier IS DISTINCT FROM 'free' THEN RETURN TRUE; END IF;

  -- Free tier: check lifetime total
  IF v_total >= p_limit THEN RETURN FALSE; END IF;

  -- Increment counter
  UPDATE profiles
  SET total_messages_sent = total_messages_sent + 1
  WHERE id = p_user_id;

  RETURN TRUE;
END;
$$;
