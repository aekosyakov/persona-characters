-- 00089_fix_observations_rpc.sql
--
-- Fix get_companion_observations to return actual message content
-- by joining proactive_message_log with scheduled_message_log.
-- Also returns proper icon/text/time fields for the Flutter client.

CREATE OR REPLACE FUNCTION public.get_companion_observations(
  p_character_id text,
  p_limit int DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_observations jsonb;
  v_integrations jsonb;
BEGIN
  -- Recent integration-based observations with actual message content
  SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
  INTO v_observations
  FROM (
    SELECT DISTINCT ON (p.sent_at)
      p.integration_type,
      CASE p.integration_type
        WHEN 'music'    THEN E'\U0001F3B5'
        WHEN 'youtube'  THEN E'\u25B6\uFE0F'
        WHEN 'tv'       THEN E'\U0001F4FA'
        WHEN 'calendar' THEN E'\U0001F4C5'
        WHEN 'steam'    THEN E'\U0001F3AE'
        ELSE E'\U0001F4AC'
      END AS icon,
      COALESCE(s.content, '') AS text,
      p.sent_at
    FROM proactive_message_log p
    LEFT JOIN scheduled_message_log s
      ON s.user_id = p.user_id
      AND s.character_id = p.character_id
      AND s.sent_at BETWEEN p.sent_at - interval '2 minutes'
                        AND p.sent_at + interval '2 minutes'
    WHERE p.user_id = v_user_id
      AND p.character_id = p_character_id
      AND p.integration_type IN ('music', 'calendar', 'tv', 'youtube', 'steam')
    ORDER BY p.sent_at DESC, s.sent_at DESC
    LIMIT p_limit
  ) t
  WHERE t.text != '';

  -- Connected integrations
  SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
  INTO v_integrations
  FROM (
    SELECT integration_type, enabled, updated_at
    FROM user_integrations
    WHERE user_id = v_user_id
      AND enabled = true
  ) t;

  RETURN jsonb_build_object(
    'observations', v_observations,
    'connected_integrations', v_integrations
  );
END;
$$;
