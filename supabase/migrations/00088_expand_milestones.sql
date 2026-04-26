-- 00088_expand_milestones.sql
--
-- Add early milestones: 3d, 14d, 21d days + 10msg, 50msg.
-- Updates get_companion_milestones RPC with full milestone list.

CREATE OR REPLACE FUNCTION public.get_companion_milestones(p_character_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_days_together int;
  v_message_count int;
  v_secrets_count int;
  v_first_conversation_at timestamptz;
  v_streak_days int;
  v_best_streak_days int;
  v_milestones jsonb := '[]'::jsonb;
  v_sent_keys text[];
BEGIN
  -- Get conversation stats
  SELECT
    COALESCE(extract(day from now() - min(c.created_at))::int, 0),
    COALESCE(sum(c.message_count)::int, 0),
    min(c.created_at)
  INTO v_days_together, v_message_count, v_first_conversation_at
  FROM conversations c
  WHERE c.user_id = v_user_id
    AND c.character_id = p_character_id;

  -- Get streak data
  SELECT COALESCE(rl.streak_days, 0), COALESCE(rl.best_streak_days, 0)
  INTO v_streak_days, v_best_streak_days
  FROM relationship_levels rl
  WHERE rl.user_id = v_user_id
    AND rl.character_id = p_character_id;

  -- Get secrets count
  SELECT COALESCE(count(*)::int, 0)
  INTO v_secrets_count
  FROM secret_unlocks
  WHERE user_id = v_user_id
    AND character_id = p_character_id;

  -- Get already-sent event keys
  SELECT COALESCE(array_agg(data_key), '{}')
  INTO v_sent_keys
  FROM proactive_message_log
  WHERE user_id = v_user_id
    AND character_id = p_character_id
    AND integration_type = 'event';

  -- Days milestones
  v_milestones := v_milestones || jsonb_build_object(
    'key', 'days_together',
    'value', v_days_together,
    'started_at', v_first_conversation_at,
    'next_milestone',
      CASE
        WHEN v_days_together < 3 THEN 3
        WHEN v_days_together < 7 THEN 7
        WHEN v_days_together < 14 THEN 14
        WHEN v_days_together < 21 THEN 21
        WHEN v_days_together < 30 THEN 30
        WHEN v_days_together < 100 THEN 100
        WHEN v_days_together < 365 THEN 365
        ELSE NULL
      END,
    'next_label',
      CASE
        WHEN v_days_together < 3 THEN '3 days'
        WHEN v_days_together < 7 THEN '1 week'
        WHEN v_days_together < 14 THEN '2 weeks'
        WHEN v_days_together < 21 THEN '3 weeks'
        WHEN v_days_together < 30 THEN '1 month'
        WHEN v_days_together < 100 THEN '100 days'
        WHEN v_days_together < 365 THEN '1 year'
        ELSE NULL
      END,
    'reached_milestones', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'target', t.target,
        'label', t.label,
        'celebrated', t.key = ANY(v_sent_keys)
      )), '[]'::jsonb)
      FROM (VALUES
        (3, '3 days', 'event:3day'),
        (7, '1 week', 'event:7day'),
        (14, '2 weeks', 'event:14day'),
        (21, '3 weeks', 'event:21day'),
        (30, '1 month', 'event:30day'),
        (100, '100 days', 'event:100day'),
        (365, '1 year', 'event:1year')
      ) AS t(target, label, key)
      WHERE t.target <= v_days_together
    )
  );

  -- Message count milestones
  v_milestones := v_milestones || jsonb_build_object(
    'key', 'messages',
    'value', v_message_count,
    'next_milestone',
      CASE
        WHEN v_message_count < 10 THEN 10
        WHEN v_message_count < 50 THEN 50
        WHEN v_message_count < 100 THEN 100
        WHEN v_message_count < 500 THEN 500
        WHEN v_message_count < 1000 THEN 1000
        ELSE NULL
      END,
    'next_label',
      CASE
        WHEN v_message_count < 10 THEN '10 messages'
        WHEN v_message_count < 50 THEN '50 messages'
        WHEN v_message_count < 100 THEN '100 messages'
        WHEN v_message_count < 500 THEN '500 messages'
        WHEN v_message_count < 1000 THEN '1000 messages'
        ELSE NULL
      END,
    'reached_milestones', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'target', t.target,
        'label', t.label,
        'celebrated', t.key = ANY(v_sent_keys)
      )), '[]'::jsonb)
      FROM (VALUES
        (10, '10 messages', 'event:10msg'),
        (50, '50 messages', 'event:50msg'),
        (100, '100 messages', 'event:100msg'),
        (500, '500 messages', 'event:500msg'),
        (1000, '1000 messages', 'event:1000msg')
      ) AS t(target, label, key)
      WHERE t.target <= v_message_count
    )
  );

  -- Secrets
  v_milestones := v_milestones || jsonb_build_object(
    'key', 'secrets',
    'value', v_secrets_count,
    'first_secret_celebrated', 'event:first_secret' = ANY(v_sent_keys)
  );

  RETURN jsonb_build_object(
    'days_together', v_days_together,
    'message_count', v_message_count,
    'secrets_count', v_secrets_count,
    'started_at', v_first_conversation_at,
    'streak_days', v_streak_days,
    'best_streak_days', v_best_streak_days,
    'milestones', v_milestones
  );
END;
$$;
