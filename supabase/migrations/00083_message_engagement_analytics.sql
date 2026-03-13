-- 00083_message_engagement_analytics.sql
--
-- Message engagement analytics for the v2 messaging system.
-- 1. response_detected column on scheduled_message_log
-- 2. detect_proactive_responses() — marks responded proactive messages
-- 3. message_engagement_daily materialized view — per-user daily stats
-- 4. get_message_engagement() RPC — dashboard data
-- 5. Schedule response detection in existing cron

-- =============================================================================
-- 1. Response tracking column
-- =============================================================================

ALTER TABLE public.scheduled_message_log
  ADD COLUMN IF NOT EXISTS response_detected boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS responded_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_sml_response
  ON public.scheduled_message_log(user_id, response_detected)
  WHERE response_detected = false;

-- =============================================================================
-- 2. Detect responses to proactive messages
--    A "response" = user sent a message in the same conversation within 2 hours
--    of receiving a proactive message.
-- =============================================================================

CREATE OR REPLACE FUNCTION detect_proactive_responses()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  updated_count integer;
BEGIN
  WITH responded AS (
    SELECT DISTINCT sml.id AS log_id, first_response.created_at AS resp_at
    FROM scheduled_message_log sml
    -- Find the conversation for this user+character
    JOIN conversations c
      ON c.user_id = sml.user_id
      AND c.character_id = sml.character_id
    -- Find first user message after the proactive message (within 2h)
    JOIN LATERAL (
      SELECT m.created_at
      FROM messages m
      WHERE m.conversation_id = c.id
        AND m.role = 'user'
        AND m.created_at > sml.sent_at
        AND m.created_at < sml.sent_at + INTERVAL '2 hours'
      ORDER BY m.created_at ASC
      LIMIT 1
    ) first_response ON true
    WHERE sml.response_detected = false
      AND sml.sent_at > NOW() - INTERVAL '48 hours' -- only check recent
  )
  UPDATE scheduled_message_log sml
  SET response_detected = true,
      responded_at = r.resp_at
  FROM responded r
  WHERE sml.id = r.log_id;

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$$;

-- Service role only
REVOKE EXECUTE ON FUNCTION detect_proactive_responses() FROM anon, authenticated;

-- =============================================================================
-- 3. Daily message engagement materialized view
-- =============================================================================

CREATE MATERIALIZED VIEW IF NOT EXISTS message_engagement_daily AS
SELECT
  date_trunc('day', m.created_at)::date AS day,

  -- Total messages
  COUNT(*) FILTER (WHERE m.role = 'user') AS user_messages,
  COUNT(*) FILTER (WHERE m.role = 'assistant') AS assistant_messages,
  COUNT(*) AS total_messages,

  -- Unique active users
  COUNT(DISTINCT c.user_id) FILTER (WHERE m.role = 'user') AS active_users,

  -- Messages per user per day
  CASE WHEN COUNT(DISTINCT c.user_id) FILTER (WHERE m.role = 'user') > 0
    THEN ROUND(
      COUNT(*) FILTER (WHERE m.role = 'user')::numeric /
      COUNT(DISTINCT c.user_id) FILTER (WHERE m.role = 'user'),
      1
    )
    ELSE 0
  END AS msgs_per_user_per_day,

  -- Proactive messages by category
  COUNT(*) FILTER (
    WHERE m.role = 'assistant'
      AND (m.metadata->>'type') = 'spontaneous'
      AND (m.metadata->>'source') = 'haiku'
      AND (m.metadata->>'slot') IS NOT NULL
  ) AS slot_messages,

  COUNT(*) FILTER (
    WHERE m.role = 'assistant'
      AND (m.metadata->>'source') = 'random'
  ) AS random_messages,

  COUNT(*) FILTER (
    WHERE m.role = 'assistant'
      AND (m.metadata->>'source') = 'reaction'
  ) AS reaction_messages,

  COUNT(*) FILTER (
    WHERE m.role = 'assistant'
      AND (m.metadata->>'source') = 'event'
  ) AS event_messages,

  COUNT(*) FILTER (
    WHERE m.role = 'assistant'
      AND (m.metadata->>'type') = 'photo'
  ) AS photo_messages,

  COUNT(*) FILTER (
    WHERE m.role = 'assistant'
      AND (m.metadata->>'type') = 'secret'
  ) AS secret_messages

FROM messages m
JOIN conversations c ON c.id = m.conversation_id
WHERE m.created_at > NOW() - INTERVAL '90 days'
GROUP BY date_trunc('day', m.created_at)::date;

CREATE UNIQUE INDEX IF NOT EXISTS idx_msg_engagement_day
  ON message_engagement_daily(day);

-- =============================================================================
-- 4. Dashboard RPC: get_message_engagement(days_back)
-- =============================================================================

CREATE OR REPLACE FUNCTION get_message_engagement(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  result jsonb;
BEGIN
  -- First, detect any new responses
  PERFORM detect_proactive_responses();

  SELECT jsonb_build_object(
    'period_days', p_days,
    'generated_at', NOW(),

    -- Key metric: messages per user per day (average over period)
    'avg_msgs_per_user_per_day', (
      SELECT ROUND(AVG(msgs_per_user_per_day), 1)
      FROM message_engagement_daily
      WHERE day >= CURRENT_DATE - p_days
    ),

    -- Daily active users (average)
    'avg_daily_active_users', (
      SELECT ROUND(AVG(active_users), 0)
      FROM message_engagement_daily
      WHERE day >= CURRENT_DATE - p_days
    ),

    -- Total messages in period
    'total_user_messages', (
      SELECT COALESCE(SUM(user_messages), 0)
      FROM message_engagement_daily
      WHERE day >= CURRENT_DATE - p_days
    ),

    -- Proactive message breakdown
    'proactive_breakdown', (
      SELECT jsonb_build_object(
        'slot', COALESCE(SUM(slot_messages), 0),
        'random', COALESCE(SUM(random_messages), 0),
        'reaction', COALESCE(SUM(reaction_messages), 0),
        'event', COALESCE(SUM(event_messages), 0),
        'photo', COALESCE(SUM(photo_messages), 0),
        'secret', COALESCE(SUM(secret_messages), 0)
      )
      FROM message_engagement_daily
      WHERE day >= CURRENT_DATE - p_days
    ),

    -- Response rates by category
    'response_rates', (
      SELECT jsonb_build_object(
        'overall', ROUND(
          COUNT(*) FILTER (WHERE response_detected)::numeric /
          NULLIF(COUNT(*), 0), 3
        ),
        'by_source', jsonb_build_object(
          'slot', ROUND(
            COUNT(*) FILTER (WHERE response_detected AND (metadata->>'source') IS NULL)::numeric /
            NULLIF(COUNT(*) FILTER (WHERE (metadata->>'source') IS NULL), 0), 3
          ),
          'random', ROUND(
            COUNT(*) FILTER (WHERE response_detected AND metadata->>'source' = 'random')::numeric /
            NULLIF(COUNT(*) FILTER (WHERE metadata->>'source' = 'random'), 0), 3
          ),
          'reaction', ROUND(
            COUNT(*) FILTER (WHERE response_detected AND metadata->>'source' = 'reaction')::numeric /
            NULLIF(COUNT(*) FILTER (WHERE metadata->>'source' = 'reaction'), 0), 3
          ),
          'event', ROUND(
            COUNT(*) FILTER (WHERE response_detected AND metadata->>'source' = 'event')::numeric /
            NULLIF(COUNT(*) FILTER (WHERE metadata->>'source' = 'event'), 0), 3
          )
        )
      )
      FROM scheduled_message_log
      WHERE sent_at >= CURRENT_DATE - p_days
    ),

    -- Health: target ranges
    'health', jsonb_build_object(
      'msgs_per_day_target', '5-20',
      'msgs_per_week_target', '>50',
      'status', (
        SELECT CASE
          WHEN AVG(msgs_per_user_per_day) >= 5 AND AVG(msgs_per_user_per_day) <= 20
            THEN 'healthy'
          WHEN AVG(msgs_per_user_per_day) < 5
            THEN 'low_engagement'
          ELSE 'high_engagement'
        END
        FROM message_engagement_daily
        WHERE day >= CURRENT_DATE - 7
      )
    ),

    -- Daily trend (last 7 days)
    'daily_trend', (
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
          'day', day,
          'active_users', active_users,
          'msgs_per_user', msgs_per_user_per_day,
          'total_messages', total_messages
        ) ORDER BY day
      ), '[]'::jsonb)
      FROM message_engagement_daily
      WHERE day >= CURRENT_DATE - 7
    ),

    -- Top characters by engagement
    'top_characters', (
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
          'character_id', character_id,
          'total_sent', total_sent,
          'response_rate', response_rate
        ) ORDER BY total_sent DESC
      ), '[]'::jsonb)
      FROM (
        SELECT
          character_id,
          COUNT(*) AS total_sent,
          ROUND(
            COUNT(*) FILTER (WHERE response_detected)::numeric /
            NULLIF(COUNT(*), 0), 3
          ) AS response_rate
        FROM scheduled_message_log
        WHERE sent_at >= CURRENT_DATE - p_days
        GROUP BY character_id
        ORDER BY COUNT(*) DESC
        LIMIT 10
      ) top
    )
  ) INTO result;

  RETURN result;
END;
$$;

-- Service role only
REVOKE EXECUTE ON FUNCTION get_message_engagement(integer) FROM anon, authenticated;

-- =============================================================================
-- 5. Schedule daily view refresh + response detection
-- =============================================================================

-- Add response detection to scheduled-messages cron (runs every 15 min anyway)
-- This is handled in code — just add the refresh job for the materialized view.
SELECT cron.schedule(
  'refresh-message-engagement',
  '15 4 * * *',  -- daily at 04:15 UTC (after character_engagement at 04:00)
  'REFRESH MATERIALIZED VIEW CONCURRENTLY message_engagement_daily'
);
