-- RPC function: get_eligible_scheduled_pairs
-- Returns user+character pairs eligible for spontaneous messages.
-- Called by the scheduled-messages Edge Function (service-role only).
--
-- Eligibility criteria:
--   - relationship_levels.is_active = true AND level >= 3
--   - conversation exists with message_count >= 5
--   - last_spontaneous_at is NULL or > 24 hours ago
--   - last_message_at is > 2 hours ago (user not actively chatting)

CREATE OR REPLACE FUNCTION public.get_eligible_scheduled_pairs()
RETURNS TABLE (
  user_id       uuid,
  character_id  text,
  level         int,
  relationship_type text,
  subscription_tier text,
  fcm_token     text,
  notification_preferences jsonb,
  timezone      text,
  display_name  text,
  conversation_id uuid,
  last_message_at timestamptz,
  last_spontaneous_at timestamptz,
  message_count int
)
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT
    rl.user_id,
    rl.character_id,
    rl.level,
    rl.relationship_type,
    p.subscription_tier,
    p.fcm_token,
    p.notification_preferences,
    p.timezone,
    p.display_name,
    c.id AS conversation_id,
    c.last_message_at,
    c.last_spontaneous_at,
    c.message_count
  FROM relationship_levels rl
  JOIN profiles p ON p.id = rl.user_id
  JOIN conversations c ON c.user_id = rl.user_id AND c.character_id = rl.character_id
  WHERE rl.is_active = true
    AND rl.level >= 3
    AND c.message_count >= 5
    -- No spontaneous message in last 24 hours
    AND (c.last_spontaneous_at IS NULL OR c.last_spontaneous_at < now() - interval '24 hours')
    -- User not actively chatting (last message > 2 hours ago)
    AND (c.last_message_at IS NULL OR c.last_message_at < now() - interval '2 hours')
    -- User has an FCM token (can receive push)
    AND p.fcm_token IS NOT NULL;
$$;

-- Only callable via service_role (the Edge Function uses service-role client)
REVOKE EXECUTE ON FUNCTION public.get_eligible_scheduled_pairs() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_eligible_scheduled_pairs() TO service_role;
