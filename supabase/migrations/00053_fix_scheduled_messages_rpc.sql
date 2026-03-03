-- 00053_fix_scheduled_messages_rpc.sql
-- Fix get_eligible_scheduled_pairs: columns relationship_type and is_active
-- were removed in 00052_mode_based_relationships.sql but this RPC was not updated.
-- Result: scheduled-messages edge function has been returning 500 on every call.
--
-- Also aligns thresholds with the edge function code:
--   level >= 1 (was 2), message_count >= 2 (was 3), cooldown 6h (was 24h)

BEGIN;

-- Drop and recreate with updated signature (relationship_type → mode)
DROP FUNCTION IF EXISTS public.get_eligible_scheduled_pairs();

CREATE OR REPLACE FUNCTION public.get_eligible_scheduled_pairs()
RETURNS TABLE(
  user_id uuid,
  character_id text,
  level integer,
  mode text,
  subscription_tier text,
  fcm_token text,
  notification_preferences jsonb,
  timezone text,
  display_name text,
  conversation_id uuid,
  last_message_at timestamptz,
  last_spontaneous_at timestamptz,
  message_count integer
)
LANGUAGE sql
STABLE SECURITY DEFINER
AS $$
  SELECT
    rl.user_id,
    rl.character_id,
    rl.level,
    rl.mode,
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
  WHERE rl.level >= 1
    AND c.message_count >= 2
    -- No spontaneous message in last 6 hours
    AND (c.last_spontaneous_at IS NULL OR c.last_spontaneous_at < now() - interval '6 hours')
    -- User not actively chatting (last message > 2 hours ago)
    AND (c.last_message_at IS NULL OR c.last_message_at < now() - interval '2 hours')
    -- No recent interaction (avoids double-messaging after active chat)
    AND (rl.last_interaction_at IS NULL OR rl.last_interaction_at < now() - interval '6 hours')
    -- User has an FCM token (can receive push)
    AND p.fcm_token IS NOT NULL;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- Health tracking: cron_job_log table for monitoring edge function results
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.cron_job_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  function_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('success', 'error')),
  status_code integer,
  result jsonb,
  error_message text,
  execution_time_ms integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Index for quick lookups by function + time
CREATE INDEX IF NOT EXISTS idx_cron_job_log_function_time
  ON public.cron_job_log (function_name, created_at DESC);

-- Auto-cleanup: keep only last 7 days
CREATE OR REPLACE FUNCTION public.cleanup_cron_job_log()
RETURNS void
LANGUAGE sql
AS $$
  DELETE FROM public.cron_job_log WHERE created_at < now() - interval '7 days';
$$;

-- RPC to check health: returns functions that have been failing
CREATE OR REPLACE FUNCTION public.get_unhealthy_cron_jobs(lookback_hours integer DEFAULT 6)
RETURNS TABLE(
  function_name text,
  consecutive_failures bigint,
  last_success timestamptz,
  last_error text,
  last_run timestamptz
)
LANGUAGE sql
STABLE
AS $$
  WITH recent AS (
    SELECT
      cjl.function_name,
      cjl.status,
      cjl.error_message,
      cjl.created_at,
      ROW_NUMBER() OVER (PARTITION BY cjl.function_name ORDER BY cjl.created_at DESC) as rn
    FROM cron_job_log cjl
    WHERE cjl.created_at > now() - make_interval(hours => lookback_hours)
  ),
  failures AS (
    SELECT
      r.function_name,
      COUNT(*) FILTER (WHERE r.status = 'error') as consecutive_failures,
      MAX(r.created_at) FILTER (WHERE r.status = 'success') as last_success,
      (SELECT r2.error_message FROM recent r2 WHERE r2.function_name = r.function_name AND r2.rn = 1) as last_error,
      MAX(r.created_at) as last_run
    FROM recent r
    GROUP BY r.function_name
  )
  SELECT f.function_name, f.consecutive_failures, f.last_success, f.last_error, f.last_run
  FROM failures f
  WHERE f.consecutive_failures > 0
  ORDER BY f.consecutive_failures DESC;
$$;

-- RLS: only service role can write, no user access needed
ALTER TABLE public.cron_job_log ENABLE ROW LEVEL SECURITY;

COMMIT;
